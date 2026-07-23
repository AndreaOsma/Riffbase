/**
 * Song module constants (API paths fragments, limits).
 */

import { API_SONGS } from "../../config";

export const API_RECORDINGS = (sid: string) => `${API_SONGS}/${sid}/recordings`;
export const API_RELATIONS = (sid: string) => `${API_SONGS}/${sid}/relations`;
export const MAX_IMAGE_UPLOAD_BYTES = 6 * 1024 * 1024;
export const MAX_AUDIO_UPLOAD_BYTES = 256 * 1024 * 1024;
