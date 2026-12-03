import * as schema from "@fairshare/db";
import { drizzle } from "drizzle-orm/d1";

import { createApp } from "./app";
import { runCleanup } from "./cleanup";

const app = createApp();

export default {
	fetch: app.fetch,
	async scheduled(_controller, env, _ctx) {
		const db = drizzle(env.DB, { schema });
		await runCleanup(db, new Date());
	},
} satisfies ExportedHandler<CloudflareBindings>;
