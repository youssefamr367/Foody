import "reflect-metadata";
import http from "http";
import {createApp} from "./app";
import {env} from "./lib/config/env";
import {db} from "./lib/knex/knex";


const app = createApp();
const server = http.createServer(app);

server.listen(env.port, () => {
    console.log(`Server listening on port ${env.port}`);
});

async function shutdown() {
    console.log("Shutting down...");
    server.close(async () => {
        try {
            await db.destroy();
        } catch {}
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
