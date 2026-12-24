import { version } from "../package.json";
import { MIGRATIONS } from "./migrate.ts";

export const VERSION: string = version;

export const LATEST_MIGRATION: string = MIGRATIONS[MIGRATIONS.length - 1]!.name;
