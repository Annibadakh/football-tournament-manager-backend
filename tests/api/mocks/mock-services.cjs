// Minimal Razorpay Orders API mock for local tests
const http = require("http");
let n = 0;
http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method === "POST" && req.url.endsWith("/orders")) {
        const input = JSON.parse(body || "{}");
        n += 1;
        const order = {
          id: `order_mock${Date.now()}${n}`,
          entity: "order",
          amount: input.amount,
          currency: input.currency,
          receipt: input.receipt,
          status: "created",
        };
        console.log(
          "order",
          JSON.stringify(order),
          "auth",
          req.headers.authorization ? "yes" : "no",
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(order));
      }
      // YouTube oEmbed mock: ids starting "NoEmbed" → 401 (embedding off), "Private" → 404
      if (req.method === "GET" && req.url.startsWith("/oembed")) {
        const target = new URL(req.url, "http://x").searchParams.get("url") || "";
        const id = new URL(target).searchParams.get("v") || "";
        if (id.startsWith("NoEmbed")) {
          res.writeHead(401);
          return res.end("Unauthorized");
        }
        if (id.startsWith("Private")) {
          res.writeHead(404);
          return res.end("Not Found");
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            title: `Mock video ${id}`,
            author_name: "Maidaan Baller",
            thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          }),
        );
      }
      res.writeHead(404);
      res.end("{}");
    });
  })
  .listen(5098, () => console.log("mock razorpay on 5098"));
