import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

config({
    path: process.argv.includes("--dev")
        ? ".env.dev" // Usage: npx prisma@latest ... -- --dev
        : ".env",
    override: true,
});

export default defineConfig({
    schema: path.join("prisma"),
});