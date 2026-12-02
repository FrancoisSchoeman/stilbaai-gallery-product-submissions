export const PRODUCT_DRAFT_KEY = 'stilbaai-product-draft';

export interface ProductDraftImage {
  previewUrl: string;
  mediaId: number;
}

export interface ProductDraftFormData {
  title: string;
  sellingPrice: string;
  artistName: string;
  exhibitionName: string;
  fullDescription: string;
  shortDescription: string;
  length: string;
  width: string;
  medium: string;
}

export interface ProductDraft {
  formData: ProductDraftFormData;
  images: ProductDraftImage[];
  savedAt: number;
}

export const emptyProductFormData: ProductDraftFormData = {
  title: '',
  sellingPrice: '',
  artistName: '',
  exhibitionName: '',
  fullDescription: '',
  shortDescription: '',
  length: '',
  width: '',
  medium: '',
};

export function isProductDraftEmpty(
  formData: ProductDraftFormData,
  images: ProductDraftImage[],
): boolean {
  const hasText = Object.values(formData).some(
    (value) => value.trim().length > 0,
  );
  return !hasText && images.length === 0;
}

export function loadProductDraft(): ProductDraft | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = sessionStorage.getItem(PRODUCT_DRAFT_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as ProductDraft;
    if (
      !parsed?.formData ||
      !Array.isArray(parsed.images) ||
      typeof parsed.savedAt !== 'number'
    ) {
      return null;
    }

    // Only keep images with durable http(s) preview URLs + valid media IDs
    const images = parsed.images.filter(
      (image) =>
        typeof image.mediaId === 'number' &&
        image.mediaId > 0 &&
        typeof image.previewUrl === 'string' &&
        /^https?:\/\//.test(image.previewUrl),
    );

    return { ...parsed, images };
  } catch {
    return null;
  }
}

export function saveProductDraft(
  formData: ProductDraftFormData,
  images: ProductDraftImage[],
): void {
  if (typeof window === 'undefined') return;

  if (isProductDraftEmpty(formData, images)) {
    clearProductDraft();
    return;
  }

  const draft: ProductDraft = {
    formData,
    images: images.map(({ mediaId, previewUrl }) => ({ mediaId, previewUrl })),
    savedAt: Date.now(),
  };

  try {
    sessionStorage.setItem(PRODUCT_DRAFT_KEY, JSON.stringify(draft));
  } catch (error) {
    console.error('Failed to save product draft:', error);
  }
}

export function clearProductDraft(): void {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(PRODUCT_DRAFT_KEY);
}
