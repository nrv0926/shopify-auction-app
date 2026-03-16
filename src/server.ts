import express from "express";
import pinoHttp from "pino-http";
import { env } from "./config/env.js";
import auctionRoutes from "./routes/auction.routes.js";
import storefrontRoutes from "./routes/storefront.routes.js";
import { handleAppUninstalled, handleCustomerDelete, handleOrderCreate, handleProductDelete, handleProductUpdate } from "./webhooks/shopify.webhooks.js";
import { checkoutHandoffWorker, lotCloseSweepWorker, lotCloseWorker, scheduleCloseSweep } from "./jobs/lot-close.worker.js";
import { internalEventWorker } from "./events/internal-event.worker.js";

const app = express();
app.set("trust proxy", true);

app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    }
  })
);
app.use(pinoHttp());

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/webhooks/products/update", handleProductUpdate);
app.post("/webhooks/products/delete", handleProductDelete);
app.post("/webhooks/orders/create", handleOrderCreate);
app.post("/webhooks/customers/delete", handleCustomerDelete);
app.post("/webhooks/app/uninstalled", handleAppUninstalled);
app.use("/api", auctionRoutes);
app.use("/api", storefrontRoutes);
app.use(env.APP_PROXY_PATH, storefrontRoutes);

const server = app.listen(env.PORT, () => {
  // keep workers referenced in process lifecycle
  void lotCloseWorker;
  void lotCloseSweepWorker;
  void checkoutHandoffWorker;
  void internalEventWorker;
  void scheduleCloseSweep(new Date());
  console.log(`auction app listening on ${env.PORT}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    server.close(() => process.exit(0));
  });
}
