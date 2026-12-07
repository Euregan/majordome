import express from "express";
import { WebSocketServer } from "ws";
import graphqlRouter, { subscriptionServer } from "./http/graphql";
import mcpRouter from "./http/mcp";
import { startWatching } from "./watcher";
import { startScheduler } from "./scheduler";

export const app = express();

app.get("/health", (request, response) => {
  response.status(200).json({ healthy: true });
});

// Local app: the API only listens on localhost (see docker-compose.yml), so there is no auth
app.use("/graphql", graphqlRouter);
app.use("/mcp", mcpRouter);

export const api = (): Promise<void> =>
  new Promise((resolve) => {
    const server = app.listen(process.env.PORT, () => {
      console.log("Majordome running on port", process.env.PORT);
      startScheduler();
      startWatching();
      resolve();
    });
    subscriptionServer(new WebSocketServer({ server, path: "/graphql" }));
  });
