import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "./index.js";

test("loads the generated Prisma client runtime", () => {
    assert.ok(prisma);
});
