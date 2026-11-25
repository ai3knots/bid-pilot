import type { Request, Response } from "express";
import { sendData } from "../../shared/http/envelope.js";
import { catalogs } from "./meta.catalogs.js";

export class MetaController {
  catalogs = (_req: Request, res: Response): void => {
    sendData(res, catalogs());
  };
}
