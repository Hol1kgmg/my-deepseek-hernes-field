import net from "node:net";

// dsh は 0.0.0.0 での待ち受けを拒否するが、Durable Object がどのアドレスに接続するかは環境で変わる
net
  .createServer((inbound) => {
    const outbound = net.connect(3080, "127.0.0.1");
    inbound.pipe(outbound).pipe(inbound);
    inbound.on("error", () => outbound.destroy());
    outbound.on("error", () => inbound.destroy());
  })
  .listen(8080, "0.0.0.0");
