import { DirectoryBackup, DirectoryBackupGateway, type DirectoryBackupRecord } from "@cloudflare/sandbox";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { isOwner } from "./access.ts";
import { DEEPSEEK_HOST, withApiKey } from "./egress.ts";
import { isSameSiteRequest, toBrowserResponse, toContainerRequest } from "./proxy.ts";

export { DirectoryBackupGateway };

const PORT = 8080;
const DATA_DIR = "/data";
const CHECK_INTERVAL_MS = 60_000;
const IDLE_LIMIT_MS = 10 * 60_000;
const READY_TIMEOUT_MS = 90_000;
const BACKUP_GENERATIONS = 3;

// 接続中のタブは WebSocket を張り続けるので、ESTABLISHED の数で使用中かを見る
const PROBE_SCRIPT = `
[ -e /tmp/dsh-start ] || exit 3
awk -v port=":$(printf '%04X' ${PORT})$" '$2 ~ port && $4 == "01"' /proc/net/tcp | wc -l
cd ${DATA_DIR} && find . -path ./home/cache -prune -o -type f -printf '%p %s %T@\\n' | sort | sha256sum | cut -d' ' -f1
`;

interface SavedState {
  fingerprint: string;
  backups: DirectoryBackupRecord[];
}

export class DeepSeekEgress extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    const authorized = withApiKey(request, this.env.DEEPSEEK_ORIGIN, this.env.DEEPSEEK_API_KEY);
    if (!authorized) return new Response("Forbidden", { status: 403 });
    // 転送先が別ホストへ誘導しても API キーを持ち出させない
    return fetch(authorized, { redirect: "manual" });
  }
}

export class ChatContainer extends DurableObject<Env> {
  readonly #container: Container;
  readonly #backups: DirectoryBackup;
  #starting: Promise<string> | undefined;
  #stopping: Promise<void> | undefined;
  #cookie: string | undefined;
  #lastActiveAt = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (!ctx.container) throw new Error("No container is configured");
    this.#container = ctx.container;
    this.#backups = new DirectoryBackup(ctx.container, ctx.exports.DirectoryBackupGateway, {
      binding: "BACKUPS",
      prefix: "dsh/",
    });
  }

  override async fetch(request: Request): Promise<Response> {
    this.#lastActiveAt = Date.now();
    const cookie = await this.#ready();
    const response = await this.#container
      .getTcpPort(PORT)
      .fetch(toContainerRequest(request, this.env.PUBLIC_HOST, cookie), { redirect: "manual" });
    // 画面からログアウトすると Cookie が失効する。次のリクエストで取り直す
    if (response.status === 401) this.#cookie = undefined;
    return toBrowserResponse(response);
  }

  override async alarm(): Promise<void> {
    if (!this.#container.running) return;
    if (!this.#starting) {
      const probe = await this.#probe();
      if (probe) {
        if (probe.connections > 0) this.#lastActiveAt = Date.now();
        await this.#save(probe.fingerprint);
        // 保存中にリクエストが来ていれば止めない
        if (Date.now() - this.#lastActiveAt > IDLE_LIMIT_MS) {
          this.#stopping = this.#stop().finally(() => (this.#stopping = undefined));
          await this.#stopping;
          return;
        }
      }
    }
    await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL_MS);
  }

  async #ready(): Promise<string> {
    await this.#stopping;
    if (this.#container.running && this.#cookie) return this.#cookie;
    this.#starting ??= this.#start().finally(() => (this.#starting = undefined));
    return this.#starting;
  }

  async #start(): Promise<string> {
    this.#cookie = undefined;
    if (!this.#container.running) {
      await this.#container.interceptOutboundHttps(DEEPSEEK_HOST, this.ctx.exports.DeepSeekEgress);
      this.#container.start({
        image: this.#container.images.dsh!,
        instance: "basic",
        enableInternet: false,
        env: {
          PUBLIC_HOST: this.env.PUBLIC_HOST,
          DSH_HOME: `${DATA_DIR}/home`,
          DSH_TELEMETRY_DISABLED: "1",
          DEEPSEEK_API_KEY: "injected-by-worker",
          NODE_EXTRA_CA_CERTS: "/etc/cloudflare/certs/cloudflare-containers-ca.crt",
        },
      });
    }
    // アラームが先に止めるので通常は届かない。アラームが失敗し続けたときの課金の歯止め
    await this.#container.setInactivityTimeout(IDLE_LIMIT_MS * 2);

    if ((await this.#sh("test -e /tmp/dsh-start")).exitCode !== 0) {
      const saved = await this.ctx.storage.get<SavedState>("saved");
      // 復元に失敗したら起動しない。空のまま起動すると、次の保存が正常な世代を押し出す
      if (saved?.backups[0]) await this.#backups.restore(saved.backups[0]);
      await this.#sh("touch /tmp/dsh-start");
    }

    this.#cookie = await this.#signIn(await this.#launchToken());
    await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL_MS);
    return this.#cookie;
  }

  async #launchToken(): Promise<string> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const { stdout } = await this.#sh("sed -n 's/^dsh web: .*[?&]token=\\([^& ]*\\).*/\\1/p' /tmp/dsh.log 2>/dev/null");
      if (stdout) return stdout;
      await scheduler.wait(300);
    }
    throw new Error("dsh did not become ready");
  }

  async #signIn(token: string): Promise<string> {
    const url = new URL(`http://${this.env.PUBLIC_HOST}/`);
    url.search = `?token=${token}`;
    const response = await this.#container.getTcpPort(PORT).fetch(url, { redirect: "manual" });
    await response.body?.cancel();
    const cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(";", 1)[0]!)
      .find((pair) => pair.startsWith("dsh-auth-"));
    if (!cookie) throw new Error(`dsh sign-in returned ${response.status}`);
    return cookie;
  }

  async #probe(): Promise<{ connections: number; fingerprint: string } | undefined> {
    const { exitCode, stdout } = await this.#sh(PROBE_SCRIPT);
    if (exitCode === 3) return undefined;
    const [connections, fingerprint] = stdout.split("\n");
    if (exitCode !== 0 || !fingerprint) throw new Error(`probe exited with ${exitCode}`);
    return { connections: Number(connections), fingerprint };
  }

  async #save(fingerprint: string): Promise<void> {
    const saved = await this.ctx.storage.get<SavedState>("saved");
    if (saved?.fingerprint === fingerprint) return;

    const backup = await this.#backups.backup({ dir: DATA_DIR, exclude: ["home/cache/"] });
    const generations = [backup, ...(saved?.backups ?? [])];
    await this.ctx.storage.put<SavedState>("saved", {
      fingerprint,
      backups: generations.slice(0, BACKUP_GENERATIONS),
    });
    for (const old of generations.slice(BACKUP_GENERATIONS)) await this.#backups.delete(old);
  }

  async #stop(): Promise<void> {
    this.#cookie = undefined;
    const exited = this.#container.monitor().catch(() => {});
    this.#container.signal(15);
    await Promise.race([exited, scheduler.wait(15_000)]);
    if (this.#container.running) await this.#container.destroy();
  }

  async #sh(script: string): Promise<{ exitCode: number; stdout: string }> {
    const process = await this.#container.exec(["sh", "-c", script]);
    const { exitCode, stdout } = await process.output();
    return { exitCode, stdout: new TextDecoder().decode(stdout).trim() };
  }
}

export default {
  async fetch(request, env) {
    const owner = await isOwner(request, {
      teamDomain: env.ACCESS_TEAM_DOMAIN,
      audience: env.ACCESS_AUD,
      allowedEmail: env.ALLOWED_EMAIL,
    });
    if (!owner || !isSameSiteRequest(request, env.PUBLIC_HOST)) {
      return new Response("Forbidden", { status: 403 });
    }
    return env.CHAT.getByName("owner").fetch(request);
  },
} satisfies ExportedHandler<Env>;
