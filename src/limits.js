// Keep in sync with the limits in firestore.rules.
//
// Firestore free plan (Spark): 1 GiB stored, 10 GiB downloaded per month,
// 50,000 reads and 20,000 writes per day. Photos are the only thing that can
// get near these numbers, so they are capped:
//   - each photo is stored twice: a small thumbnail for the gallery
//     (about 40 KB) and a full image that is only loaded when opened (up to ~330 KB)
//   - 10 photos per week (Sunday to Saturday) for the couple together
//   - 900 MB in total, which at ~300 KB a photo is roughly 3,000 photos,
//     or about 5-6 years at the full weekly limit.
export const PHOTOS_PER_WEEK = 10;
export const MAX_TOTAL_BYTES = 900000000;
export const MAX_THUMB_CHARS = 80000;
export const MAX_IMAGE_CHARS = 450000;
