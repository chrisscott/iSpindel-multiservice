import { FastifyRequest } from "fastify";
import getConfig, { Service } from "../config";
import { IspindelData } from "../index.d";
import {
  FETCH_TIMEOUT_MS,
  FetchError,
  isFetchError,
  isSafeDevicePathSegment,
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
    request.log.error(err, "Failed to load config in homeassistant hook");
    return;
  }

  const services = config.services.filter((service: Service) => service.type === "homeassistant");
  const data: IspindelData = request.body as IspindelData;

  const postData = async (
    url: string,
    deviceLabel: string,
    stateName: string,
    state: unknown,
    unitOfMeasurement: string,
    token: string,
  ) => {
    const safeUrl = sanitizeUrlForLog(url);
    const baseUrl = url.replace(/\/+$/, "");
    const payload = {
      state,
      attributes: {
        unit_of_measurement: unitOfMeasurement,
        friendly_name: `${deviceLabel} ${stateName}`,
      },
    };

    request.log.info(
      `Sending data to homeassistant at ${safeUrl} for device ${deviceLabel} for state ${stateName}`,
    );
    try {
      const response = await fetch(
        `${baseUrl}/api/states/sensor.${encodeURIComponent(deviceLabel)}_${stateName}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
          redirect: "error",
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      const resData = await response.text();
      if (!response.ok) {
        throw new FetchError(response.status, resData);
      }
      request.log.info(`${response.status} response from ${safeUrl}: ${resData}`);
    } catch (err: unknown) {
      if (isFetchError(err)) {
        request.log.error(
          err.responseData,
          `Error from homeassistant at ${safeUrl} for device ${deviceLabel}`,
        );
      } else {
        request.log.error(
          err,
          `Unexpected error sending data to homeassistant at ${safeUrl} for device ${deviceLabel}`,
        );
      }
    }
  };

  const tasks: Promise<void>[] = [];
  for (const service of services) {
    const { deviceLabel = data.name, url, token } = service;
    if (!url) {
      request.log.error(`'url' not set for homeassistant service ${deviceLabel}. Data not sent.`);
      continue;
    }
    if (!token) {
      request.log.error(
        `Home Assistant service for ${deviceLabel} does not have a token in config.json or env. Skipping service.`,
      );
      continue;
    }
    if (!isSafeDevicePathSegment(deviceLabel)) {
      request.log.error(
        "Home Assistant service has missing or invalid device name. Skipping service.",
      );
      continue;
    }

    const { temperature, battery, gravity, angle } = data;

    tasks.push(postData(url, deviceLabel, "temperature", temperature, "°F", token));
    tasks.push(postData(url, deviceLabel, "battery", battery, "Volts", token));
    tasks.push(postData(url, deviceLabel, "gravity", gravity, "SG", token));
    tasks.push(postData(url, deviceLabel, "angle", angle, "Degrees", token));
  }
  await Promise.all(tasks);
};
