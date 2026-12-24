import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";

export interface ImgBBUploadResult {
  url: string;
  displayUrl: string;
  deleteUrl?: string;
}

export async function uploadImageToImgBB(
  fileBuffer: Buffer,
  filename?: string
): Promise<ImgBBUploadResult> {
  if (!env.hasImgBB) {
    throw new AppError(
      "Image upload service is not configured. Please set IMGBB_API_KEY on the server.",
      503
    );
  }

  const base64Image = fileBuffer.toString("base64");
  const formData = new FormData();
  formData.append("image", base64Image);
  if (filename) {
    formData.append("name", filename.replace(/\.[^/.]+$/, "").slice(0, 60));
  }

  const response = await fetch(
    `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.IMGBB_API_KEY)}`,
    {
      method: "POST",
      body: formData,
    }
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "Unknown error");
    throw new AppError(`ImgBB upload failed: ${errorText}`, 502);
  }

  const data = (await response.json()) as {
    success?: boolean;
    data?: {
      url?: string;
      display_url?: string;
      delete_url?: string;
    };
  };

  if (!data?.success || !data.data?.url) {
    throw new AppError("ImgBB returned an invalid response.", 502);
  }

  return {
    url: data.data.url,
    displayUrl: data.data.display_url || data.data.url,
    deleteUrl: data.data.delete_url,
  };
}
