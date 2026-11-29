// Offscreen document: a hidden extension page where the models run. It crops control images out of
// the tab screenshot, then hands the batch to the ladder in ai.ts.

import type { ControlContext, LabelRequest, LabelResponse, Message } from "../shared/contracts";
import { labelBatch, remoteConfigValues } from "./ai";

/** Extra pixels around each control so the model sees the whole icon. */
const CROP_PAD = 4;
/** Longest side of a crop sent to a model. Icons read fine at this size and prompts stay small. */
const CROP_MAX = 160;

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("screenshot did not decode"));
    img.src = dataUrl;
  });
}

export function cropControl(img: CanvasImageSource & { width: number; height: number }, rect: NonNullable<ControlContext["rect"]>, dpr: number): string | undefined {
  const sx = Math.max(0, Math.floor((rect.x - CROP_PAD) * dpr));
  const sy = Math.max(0, Math.floor((rect.y - CROP_PAD) * dpr));
  const sw = Math.min(img.width - sx, Math.ceil((rect.width + CROP_PAD * 2) * dpr));
  const sh = Math.min(img.height - sy, Math.ceil((rect.height + CROP_PAD * 2) * dpr));
  if (sw <= 0 || sh <= 0) return undefined;
  const scale = Math.min(1, CROP_MAX / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png").split(",")[1];
}

async function withCrops(req: LabelRequest, screenshot: string | undefined): Promise<LabelRequest> {
  const controls = req.controls.map(({ rect: _rect, ...c }) => c as ControlContext);
  if (!screenshot) return { ...req, controls };
  try {
    const img = await loadImage(screenshot);
    req.controls.forEach((c, i) => {
      if (c.rect) controls[i]!.pngBase64 = cropControl(img, c.rect, req.dpr ?? 1);
    });
  } catch (err) {
    console.info("[Sayable] could not crop controls; naming from text only", err);
  }
  return { ...req, controls };
}

async function handleLabel(req: LabelRequest, screenshot?: string): Promise<LabelResponse> {
  try {
    return await labelBatch(await withCrops(req, screenshot));
  } catch (err) {
    // PrivacyBreach and model errors end here: no names for this batch, never a broken page.
    console.warn("[Sayable] naming failed", err);
    return { labels: [], skipped: err instanceof Error ? err.name : "error" };
  }
}

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  if (!("target" in msg) || msg.target !== "offscreen") return false;
  if (msg.type === "offscreen-label") {
    void handleLabel(msg.request, msg.screenshot).then(sendResponse);
    return true;
  }
  if (msg.type === "offscreen-rc") {
    sendResponse(remoteConfigValues());
    return false;
  }
  return false;
});
