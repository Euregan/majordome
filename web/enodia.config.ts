import { defineConfig, scalar } from "enodia";

export default defineConfig({
  schema: "../schema.graphql",
  client: {
    path: "./src/api.ts",
    react: {
      url: `${process.env.VITE_API_URL ?? "/api"}/graphql`,
    },
  },
  scalars: {
    Date: scalar<Date, string>({
      encode: (value) => value.toISOString(),
      decode: (value) => new Date(value),
    }),
  },
});
