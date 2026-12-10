const WC_URL = process.env.WP_URL;
const WC_CONSUMER_KEY = process.env.WC_CONSUMER_KEY;
const WC_CONSUMER_SECRET = process.env.WC_CONSUMER_SECRET;

interface WCCategory {
  id: number;
  name: string;
  slug: string;
}

interface WCTag {
  id: number;
  name: string;
  slug: string;
}

interface WCProduct {
  id: number;
  name: string;
  status: string;
  type: string;
  description: string;
  short_description: string;
  regular_price: string;
  categories: { id: number }[];
  tags: { id: number }[];
  images: { id: number; src: string }[];
}

function getAuthHeader() {
  const credentials = Buffer.from(
    `${WC_CONSUMER_KEY}:${WC_CONSUMER_SECRET}`,
  ).toString('base64');
  return `Basic ${credentials}`;
}

class WooCommerceApiError extends Error {
  status: number;
  code?: string;
  resourceId?: number;

  constructor(
    status: number,
    bodyText: string,
    code?: string,
    resourceId?: number,
  ) {
    super(`WooCommerce API error: ${status} (${code || bodyText.slice(0, 120)})`);
    this.status = status;
    this.code = code;
    this.resourceId = resourceId;
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;|&#0*38;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function normalizeTermName(name: string): string {
  return decodeHtmlEntities(name).trim().toLowerCase();
}

async function wcFetchRaw(
  endpoint: string,
  options: RequestInit = {},
): Promise<Response> {
  const url = `${WC_URL}/wp-json/wc/v3${endpoint}`;

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: getAuthHeader(),
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error('WooCommerce API Error:', response.status, errorText);

    let code: string | undefined;
    let resourceId: number | undefined;
    try {
      const parsed = JSON.parse(errorText) as {
        code?: string;
        data?: { resource_id?: number };
      };
      code = parsed.code;
      if (typeof parsed.data?.resource_id === 'number') {
        resourceId = parsed.data.resource_id;
      }
    } catch {
      // Non-JSON error response
    }

    throw new WooCommerceApiError(response.status, errorText, code, resourceId);
  }

  return response;
}

async function wcFetch<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await wcFetchRaw(endpoint, options);
  return response.json();
}

async function wcFetchAllPages<T>(baseEndpoint: string): Promise<T[]> {
  const separator = baseEndpoint.includes('?') ? '&' : '?';
  const firstResponse = await wcFetchRaw(
    `${baseEndpoint}${separator}per_page=100&page=1`,
  );
  const firstPage = (await firstResponse.json()) as T[];
  const totalPages = Number(firstResponse.headers.get('x-wp-totalpages') || '1');

  if (totalPages <= 1) {
    return firstPage;
  }

  const remainingPages = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, i) =>
      wcFetch<T[]>(`${baseEndpoint}${separator}per_page=100&page=${i + 2}`),
    ),
  );

  return [firstPage, ...remainingPages].flat();
}

// ============================================
// Categories (for Artist Names)
// ============================================

export async function getCategories(): Promise<WCCategory[]> {
  const categories = await wcFetchAllPages<WCCategory>('/products/categories');
  return categories.map((cat) => ({
    ...cat,
    name: decodeHtmlEntities(cat.name),
  }));
}

export async function findOrCreateCategory(name: string): Promise<number> {
  const trimmedName = name.trim();
  const normalizedTarget = normalizeTermName(trimmedName);

  // First, try to find existing category across all pages
  const categories = await getCategories();
  const existing = categories.find(
    (cat) => normalizeTermName(cat.name) === normalizedTarget,
  );

  if (existing) {
    return existing.id;
  }

  // Create new category; recover gracefully if WooCommerce reports term_exists
  // (e.g. slug/accent collision or concurrent creation)
  try {
    const newCategory = await wcFetch<WCCategory>('/products/categories', {
      method: 'POST',
      body: JSON.stringify({ name: trimmedName }),
    });
    return newCategory.id;
  } catch (error) {
    if (
      error instanceof WooCommerceApiError &&
      error.code === 'term_exists' &&
      error.resourceId
    ) {
      return error.resourceId;
    }
    throw error;
  }
}

// ============================================
// Tags (for Exhibition Names)
// ============================================

export async function getTags(): Promise<WCTag[]> {
  const tags = await wcFetchAllPages<WCTag>('/products/tags');
  return tags.map((tag) => ({
    ...tag,
    name: decodeHtmlEntities(tag.name),
  }));
}

export async function findOrCreateTag(name: string): Promise<number> {
  const trimmedName = name.trim();
  const normalizedTarget = normalizeTermName(trimmedName);

  // First, try to find existing tag across all pages
  const tags = await getTags();
  const existing = tags.find(
    (tag) => normalizeTermName(tag.name) === normalizedTarget,
  );

  if (existing) {
    return existing.id;
  }

  // Create new tag; recover gracefully if WooCommerce reports term_exists
  try {
    const newTag = await wcFetch<WCTag>('/products/tags', {
      method: 'POST',
      body: JSON.stringify({ name: trimmedName }),
    });
    return newTag.id;
  } catch (error) {
    if (
      error instanceof WooCommerceApiError &&
      error.code === 'term_exists' &&
      error.resourceId
    ) {
      return error.resourceId;
    }
    throw error;
  }
}

// ============================================
// Products
// ============================================

export interface CreateProductData {
  name: string;
  description: string;
  shortDescription: string;
  regularPrice: string;
  categoryId: number;
  tagId?: number;
  imageIds: number[];
}

export async function getProduct(productId: number): Promise<WCProduct | null> {
  try {
    return await wcFetch<WCProduct>(`/products/${productId}`);
  } catch {
    // Product doesn't exist or was deleted
    return null;
  }
}

export async function getProductsBatch(
  productIds: number[],
): Promise<Map<number, WCProduct>> {
  const results = new Map<number, WCProduct>();

  if (productIds.length === 0) return results;

  // Chunk requests to stay under WooCommerce's per_page=100 limit and URL length limits.
  // Let errors propagate so callers (e.g. syncUserProducts) abort instead of treating
  // a failed fetch as "all products deleted".
  const CHUNK_SIZE = 50;
  for (let i = 0; i < productIds.length; i += CHUNK_SIZE) {
    const chunk = productIds.slice(i, i + CHUNK_SIZE);
    const products = await wcFetch<WCProduct[]>(
      `/products?include=${chunk.join(',')}&per_page=${CHUNK_SIZE}`,
    );

    for (const product of products) {
      results.set(product.id, product);
    }
  }

  return results;
}

export async function createProduct(
  data: CreateProductData,
): Promise<WCProduct> {
  const productData: Record<string, unknown> = {
    name: data.name,
    type: 'simple',
    status: 'draft',
    description: data.description,
    short_description: data.shortDescription,
    regular_price: data.regularPrice,
    categories: [{ id: data.categoryId }],
    images: data.imageIds.map((id) => ({ id })),
  };

  if (data.tagId) {
    productData.tags = [{ id: data.tagId }];
  }

  return wcFetch<WCProduct>('/products', {
    method: 'POST',
    body: JSON.stringify(productData),
  });
}

// ============================================
// Media Upload
// ============================================

export async function uploadMedia(
  buffer: Buffer,
  contentType: string,
  filename: string,
): Promise<{ id: number; sourceUrl: string }> {
  const WP_MEDIA_URL =
    process.env.WP_MEDIA_URL || `${WC_URL}/wp-json/wp/v2/media`;
  const WP_USERNAME = process.env.WP_USERNAME;
  const WP_PASSWORD = process.env.WP_PASSWORD;

  const credentials = Buffer.from(`${WP_USERNAME}:${WP_PASSWORD}`).toString(
    'base64',
  );

  const response = await fetch(WP_MEDIA_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error('WordPress Media Upload Error:', errorText);
    throw new Error(`Media upload failed: ${response.status}`);
  }

  const mediaResponse = await response.json();
  return {
    id: mediaResponse.id as number,
    sourceUrl: (mediaResponse.source_url as string) || '',
  };
}
