// The whole Worker. Everything else comes from @piccolecose/uptime, which
// updates arrive through — this file and status.yaml are the parts you own.
import { createWorker } from "@piccolecose/uptime";
import config from "./status.yaml";

export default createWorker(config);
