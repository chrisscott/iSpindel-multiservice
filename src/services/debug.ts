import { FastifyRequest } from "fastify";
import { IspindelData } from "../index.d";
import { redactPayload } from "../helpers";

export default async (request: FastifyRequest): Promise<void> => {
  const payload: IspindelData = request.body as IspindelData;
  if (payload) {
    request.log.debug(redactPayload(payload), "Received data from iSpindel");
  }
};
