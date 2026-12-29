import { FastifyRequest } from "fastify";
import getConfig, { Service } from "../config";
import { IspindelData } from "../index.d";
import {
  FETCH_TIMEOUT_MS,
  FetchError,
  isFetchError,
  redactPayload,
  sanitizeUrlForLog,
} from "../helpers";

export default async (request: FastifyRequest): Promise<void> => {
  if (!request.body) {
    return;
  }

  let config;

  try {
    config = await getConfig();
  } catch (err) {
    request.log.error(err, "Failed to load config in http hook");
    return;
  }

  const services = config.services.filter((service: Service) => service.type === "http");
  const payload: IspindelData = request.body as IspindelData;

  const postData = async (
    url: string,
    deviceLabel: string,
    data: IspindelData,
    headers: Record<string, string>,
  ) => {
    const safeUrl = sanitizeUrlForLog(url);
    try {
      request.log.info(
        `Sending data to ${safeUrl} for device ${deviceLabel}: ${JSON.stringify(redactPayload(data))}`,
      );
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const resData = await response.text();
      if (!response.ok) {
        throw new FetchError(response.status, resData);
      }
      request.log.info(`${response.status} response from ${safeUrl}: ${resData}`);
    } catch (err: unknown) {
      if (isFetchError(err)) {
        request.log.error(err.responseData, `http error from ${safeUrl} for device ${deviceLabel}`);
      } else {
        request.log.error(
          err,
          `Unexpected error sending data to ${safeUrl} for device ${deviceLabel}`,
        );
      }
    }
  };

  const tasks: Promise<void>[] = [];
  for (const service of services) {
    const { url, headers = {}, deviceLabel } = service;
    const targetLabel = deviceLabel || payload.name;
    if (!url) {
      request.log.error(`'url' not set for http service ${targetLabel}. Data not sent.`);
      continue;
    }

    const dataToSend: IspindelData = deviceLabel
      ? { ...payload, name: deviceLabel }
      : { ...payload };

    tasks.push(postData(url, targetLabel, dataToSend, headers as Record<string, string>));
  }
  await Promise.all(tasks);
};
