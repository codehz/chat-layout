import index from "./index.html";

const server = Bun.serve({
  port: process.env.PORT ? Number(process.env.PORT) : 3000,
  routes: {
    "/": index,
  },
  development: true,
});

console.log(`Example running at ${server.url}`);
