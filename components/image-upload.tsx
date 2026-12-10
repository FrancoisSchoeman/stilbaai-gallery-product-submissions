'use client';

import { useState, useCallback } from 'react';
import imageCompression from 'browser-image-compression';
import { toast } from 'sonner';
import { ImagePlus, X, Loader2 } from 'lucide-react';
import Image from 'next/image';
import { cn } from '@/lib/utils';

const ALLOWED_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export interface UploadedImage {
  previewUrl: string;
  mediaId: number;
}

interface ImageUploadProps {
  images: UploadedImage[];
  onImagesChange: (images: UploadedImage[]) => void;
  onUploadingChange?: (uploading: boolean) => void;
  maxImages?: number;
  disabled?: boolean;
}

export function ImageUpload({
  images,
  onImagesChange,
  onUploadingChange,
  maxImages = 3,
  disabled = false,
}: ImageUploadProps) {
  const [isCompressing, setIsCompressing] = useState(false);

  const compressImage = async (file: File): Promise<File> => {
    try {
      return await imageCompression(file, {
        maxSizeMB: 0.8,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        fileType: 'image/jpeg' as const,
      });
    } catch (error) {
      console.error('Image compression error:', error);
      // Fall back to original file if it is already an accepted format and under the server limit
      if (
        ALLOWED_UPLOAD_TYPES.includes(file.type) &&
        file.size <= MAX_UPLOAD_BYTES
      ) {
        return file;
      }
      throw new Error(`Could not process ${file.name}`);
    }
  };

  const uploadImage = async (
    file: File,
  ): Promise<{ mediaId: number; sourceUrl: string }> => {
    const body = new FormData();
    body.append('file', file, 'image.jpg');

    let response: Response;
    try {
      response = await fetch('/api/upload-image', { method: 'POST', body });
    } catch {
      throw new Error('Network error while uploading image');
    }

    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.mediaId) {
      throw new Error(result?.error ?? `Upload failed (${response.status})`);
    }
    return {
      mediaId: result.mediaId as number,
      sourceUrl: (result.sourceUrl as string) || '',
    };
  };

  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;

      const remainingSlots = maxImages - images.length;
      if (remainingSlots <= 0) {
        toast.error(`Maximum ${maxImages} images allowed`);
        return;
      }

      const filesToProcess = Array.from(files).slice(0, remainingSlots);
      setIsCompressing(true);
      onUploadingChange?.(true);

      try {
        // Sequential keeps memory low on phones and each request small.
        const uploaded: UploadedImage[] = [];
        for (const file of filesToProcess) {
          try {
            if (!file.type.startsWith('image/')) {
              throw new Error(`${file.name} is not an image`);
            }
            const compressed = await compressImage(file);
            const blobPreview = URL.createObjectURL(compressed);
            const { mediaId, sourceUrl } = await uploadImage(compressed);
            uploaded.push({
              // Prefer durable WP URL so drafts survive navigation / reload
              previewUrl: sourceUrl || blobPreview,
              mediaId,
            });
            if (sourceUrl) {
              URL.revokeObjectURL(blobPreview);
            }
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : 'Failed to upload image',
            );
          }
        }

        if (uploaded.length > 0) {
          onImagesChange([...images, ...uploaded]);
          toast.success(`${uploaded.length} image(s) uploaded`);
        }
      } finally {
        setIsCompressing(false);
        onUploadingChange?.(false);
        // Reset input
        e.target.value = '';
      }
    },
    [images, maxImages, onImagesChange, onUploadingChange],
  );

  const removeImage = (index: number) => {
    const previewUrl = images[index].previewUrl;
    if (previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl);
    }
    const newImages = images.filter((_, i) => i !== index);
    onImagesChange(newImages);
  };

  return (
    <div className="space-y-4">
      {/* Image Preview Grid */}
      {images.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          {images.map((image, index) => (
            <div
              key={index}
              className="relative aspect-square rounded-lg overflow-hidden border border-stone-200 bg-stone-50"
            >
              <Image
                src={image.previewUrl}
                alt={`Upload ${index + 1}`}
                fill
                unoptimized
                className="object-cover"
              />
              <button
                type="button"
                onClick={() => removeImage(index)}
                disabled={disabled}
                className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
              {index === 0 && (
                <span className="absolute bottom-2 left-2 px-2 py-1 bg-stone-900/80 text-white text-xs rounded">
                  Featured
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Upload Button */}
      {images.length < maxImages && (
        <div
          className={cn(
            'border-2 border-dashed border-stone-300 rounded-lg p-8 text-center transition-colors',
            !disabled && 'hover:border-stone-400 cursor-pointer',
            disabled && 'opacity-50 cursor-not-allowed'
          )}
        >
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={handleFileSelect}
            disabled={disabled || isCompressing}
            className="hidden"
            id="image-upload"
          />
          <label
            htmlFor="image-upload"
            className={cn(
              'flex flex-col items-center gap-3',
              !disabled && !isCompressing && 'cursor-pointer'
            )}
          >
            {isCompressing ? (
              <>
                <Loader2 className="h-10 w-10 text-stone-400 animate-spin" />
                <span className="text-sm text-stone-600">
                  Uploading images...
                </span>
              </>
            ) : (
              <>
                <ImagePlus className="h-10 w-10 text-stone-400" />
                <div>
                  <span className="text-sm font-medium text-stone-700">
                    Click to upload images
                  </span>
                  <p className="text-xs text-stone-500 mt-1">
                    {images.length}/{maxImages} images • Max 1920px • JPG, PNG,
                    WebP
                  </p>
                </div>
              </>
            )}
          </label>
        </div>
      )}

      {/* Help Text */}
      <p className="text-xs text-stone-500">
        Images will be automatically compressed to a maximum of 1920px for
        optimal web performance. The first image will be set as the featured
        image.
      </p>
    </div>
  );
}
