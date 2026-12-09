import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Images, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { AppRoute } from '../../components/layout/AppShell.tsx';
import {
  AuthorizedImage,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  Modal,
  PaginationBar,
  StatusBadge,
} from '../../components/ui/Primitives.tsx';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';
import { PHOTO_TYPE_LABELS } from '../../lib/labels.ts';
import { isSuperAdminRole, type AlbumLineItem, type PhotoType } from '../../shared/types.ts';

interface GalleryItem {
  id: string;
  garmentId: string;
  photoType: PhotoType;
  albumSlotKey?: string | null;
  albumSlotLabel?: string | null;
  caption: string | null;
  garmentCode: string;
  garmentName: string;
  quantity?: number;
  physicalTagNumber: string;
  color: string;
  brand: string | null;
  orderCode: string;
  customerName: string;
  thumbnailUrl: string;
  originalUrl: string;
}

interface AlbumPhotoEntry {
  id: string;
  garmentId: string;
  photoType: PhotoType;
  albumSlotKey?: string | null;
  albumSlotLabel?: string | null;
  caption: string | null;
  uploadedByName: string;
  thumbnailUrl: string;
  originalUrl: string;
}

interface PhotoAlbumItem {
  id: string;
  garmentCode: string;
  garmentName: string;
  quantity: number;
  albumItems: AlbumLineItem[];
  physicalTagNumber: string;
  currentStatus: string;
  orderId: string;
  orderCode: string;
  customerName: string;
  photos: AlbumPhotoEntry[];
}

export function PhotoGalleryPage({ onNavigate }: { onNavigate: (p: AppRoute) => void }) {
  const { user, notify } = useAuth();
  const isSuperAdmin = isSuperAdminRole(user?.role);
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'ALBUM' | 'FLAT'>('ALBUM');
  const [page, setPage] = useState(1);
  const [photoType, setPhotoType] = useState('');
  const [search, setSearch] = useState('');
  const [lightbox, setLightbox] = useState<{
    garmentId: string;
    garmentName: string;
    physicalTagNumber: string;
    customerName: string;
    orderCode: string;
    photoType: PhotoType;
    slotLabel?: string | null;
    originalUrl: string;
  } | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const albumsQuery = useQuery({
    queryKey: ['photo-albums', page, photoType, search],
    queryFn: async () => {
      const qs = new URLSearchParams({ page: String(page), perPage: '10' });
      if (photoType) qs.set('photoType', photoType);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<PhotoAlbumItem[]>(`/api/v1/photos/albums?${qs.toString()}`);
    },
    enabled: viewMode === 'ALBUM',
  });

  const flatQuery = useQuery({
    queryKey: ['photo-gallery', page, photoType, search],
    queryFn: async () => {
      const qs = new URLSearchParams({ page: String(page), perPage: '24' });
      if (photoType) qs.set('photoType', photoType);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<GalleryItem[]>(`/api/v1/photos?${qs.toString()}`);
    },
    enabled: viewMode === 'FLAT',
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/api/v1/photos/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ['photo-gallery'] });
      queryClient.invalidateQueries({ queryKey: ['photo-albums'] });
      notify('info', 'Foto dihapus dan dicatat dalam audit log.');
    },
    onError: (err) => {
      notify('error', err instanceof ApiClientError ? err.message : 'Gagal menghapus foto.');
    },
  });

  const activeQuery = viewMode === 'ALBUM' ? albumsQuery : flatQuery;
  const albums = albumsQuery.data?.data || [];
  const flatItems = flatQuery.data?.data || [];
  const meta = activeQuery.data?.meta;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#12345A]">Galeri Foto & Album Barang</h1>
          <p className="text-sm text-slate-500">
            Foto terkelompok rapi per album pelanggan/tag fisik dan kolom jenis pakaian agar mudah
            dicari sekaligus.
          </p>
        </div>

        <div className="inline-grid grid-cols-2 rounded-xl bg-white border border-slate-200 p-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setViewMode('ALBUM');
              setPage(1);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === 'ALBUM' ? 'bg-[#0756B8] text-white' : 'text-slate-600 hover:text-[#12345A]'
            }`}
          >
            Per Album
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('FLAT');
              setPage(1);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              viewMode === 'FLAT' ? 'bg-[#0756B8] text-white' : 'text-slate-600 hover:text-[#12345A]'
            }`}
          >
            Semua Foto
          </button>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200/90 p-3.5 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari pelanggan/villa (mis. Villa De Alas), tag fisik, jenis baju..."
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0756B8]"
          />
        </div>
        <select
          value={photoType}
          onChange={(e) => {
            setPhotoType(e.target.value);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white"
        >
          <option value="">Semua Jenis Foto</option>
          {Object.entries(PHOTO_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {activeQuery.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : activeQuery.isError ? (
        <ErrorBanner
          message={
            activeQuery.error instanceof Error
              ? activeQuery.error.message
              : 'Gagal memuat galeri foto.'
          }
          onRetry={() => activeQuery.refetch()}
        />
      ) : viewMode === 'ALBUM' ? (
        albums.length === 0 ? (
          <EmptyState
            title="Belum ada album foto referensi."
            description="Foto yang diunggah pada tiap kolom album barang akan tampil tersusun per album di sini."
            icon={<FolderOpen className="h-6 w-6" />}
          />
        ) : (
          <div className="space-y-4">
            {albums.map((album) => {
              const slots = album.albumItems ?? [];
              const knownSlotKeys = new Set(slots.map((s) => s.slotKey));
              const slotGroups: Array<{
                key: string;
                title: string;
                photos: AlbumPhotoEntry[];
              }> = [];

              slots.forEach((slot, idx) => {
                const matchedPhotos = album.photos.filter((p) => p.albumSlotKey === slot.slotKey);
                if (matchedPhotos.length > 0) {
                  slotGroups.push({
                    key: slot.slotKey,
                    title: `Kolom ${idx + 1} · ${slot.label} (${slot.quantity} pcs)`,
                    photos: matchedPhotos,
                  });
                }
              });

              const otherPhotos = album.photos.filter(
                (p) => !p.albumSlotKey || !knownSlotKeys.has(p.albumSlotKey)
              );
              if (otherPhotos.length > 0) {
                slotGroups.push({
                  key: 'other',
                  title: slots.length > 0 ? 'Foto Tambahan' : `Foto Referensi (${otherPhotos.length})`,
                  photos: otherPhotos,
                });
              }

              return (
                <div
                  key={album.id}
                  className="rounded-2xl bg-white border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-[#0756B8]">
                          Tag {album.physicalTagNumber}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-slate-600">{album.orderCode}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-slate-600">{album.garmentCode}</span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-bold text-[#12345A] tabular-nums">
                          {album.quantity} pcs
                        </span>
                      </div>
                      <h2 className="mt-1 text-base sm:text-lg font-bold text-[#12345A]">
                        {album.customerName} — {album.garmentName}
                      </h2>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <StatusBadge status={album.currentStatus} />
                      <button
                        type="button"
                        onClick={() => onNavigate(`/barang/${album.id}`)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#EAF3FF] text-[#0756B8] hover:bg-[#dbeafe] text-xs font-semibold"
                      >
                        Buka Album
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {slotGroups.map((group) => (
                      <div
                        key={group.key}
                        className="rounded-xl border border-slate-200/80 bg-[#F8FAFD] p-3 space-y-2.5"
                      >
                        <p className="text-xs font-bold text-[#12345A]">
                          {group.title} · {group.photos.length} foto
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                          {group.photos.map((p) => (
                            <div
                              key={p.id}
                              className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    garmentId: album.id,
                                    garmentName: album.garmentName,
                                    physicalTagNumber: album.physicalTagNumber,
                                    customerName: album.customerName,
                                    orderCode: album.orderCode,
                                    photoType: p.photoType,
                                    slotLabel: group.title,
                                    originalUrl: p.originalUrl,
                                  })
                                }
                                className="aspect-[4/3] w-full overflow-hidden bg-slate-100"
                              >
                                <AuthorizedImage
                                  src={p.thumbnailUrl}
                                  alt={p.caption || album.garmentName}
                                />
                              </button>
                              <div className="px-2 py-1.5 flex items-center justify-between gap-1 text-[11px]">
                                <span className="font-semibold text-[#12345A] truncate">
                                  {PHOTO_TYPE_LABELS[p.photoType]}
                                </span>
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteId(p.id)}
                                    aria-label="Hapus foto"
                                    className="text-slate-400 hover:text-red-600 shrink-0"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {meta && (
              <PaginationBar
                page={meta.page}
                totalPages={meta.totalPages}
                total={meta.total}
                onPageChange={setPage}
              />
            )}
          </div>
        )
      ) : flatItems.length === 0 ? (
        <EmptyState
          title="Belum ada foto referensi."
          description="Foto barang yang diunggah saat registrasi atau inspeksi staf akan tampil di sini."
          icon={<Images className="h-6 w-6" />}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {flatItems.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl bg-white border border-slate-200/90 overflow-hidden shadow-xs flex flex-col"
              >
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      garmentId: item.garmentId,
                      garmentName: item.garmentName,
                      physicalTagNumber: item.physicalTagNumber,
                      customerName: item.customerName,
                      orderCode: item.orderCode,
                      photoType: item.photoType,
                      slotLabel: item.albumSlotLabel,
                      originalUrl: item.originalUrl,
                    })
                  }
                  className="aspect-[4/3] w-full overflow-hidden bg-slate-100"
                >
                  <AuthorizedImage src={item.thumbnailUrl} alt={item.garmentName} />
                </button>
                <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-[#0756B8]">
                        {PHOTO_TYPE_LABELS[item.photoType]}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Tag {item.physicalTagNumber}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/barang/${item.garmentId}`)}
                      className="mt-1 text-left text-xs font-bold text-[#12345A] hover:text-[#0756B8] line-clamp-1"
                    >
                      {item.garmentName}
                    </button>
                    <p className="text-[11px] text-slate-500 truncate">
                      {item.customerName}
                      {item.albumSlotLabel ? ` · ${item.albumSlotLabel}` : ''}
                    </p>
                  </div>
                  {isSuperAdmin && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setDeleteId(item.id)}
                        className="text-[11px] text-slate-400 hover:text-red-600 inline-flex items-center gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Hapus
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {meta && (
            <PaginationBar
              page={meta.page}
              totalPages={meta.totalPages}
              total={meta.total}
              onPageChange={setPage}
            />
          )}
        </>
      )}

      <Modal
        open={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
        title={lightbox ? `${lightbox.garmentName} — ${PHOTO_TYPE_LABELS[lightbox.photoType]}` : ''}
        subtitle={
          lightbox
            ? `Tag ${lightbox.physicalTagNumber} · ${lightbox.customerName} (${lightbox.orderCode})${lightbox.slotLabel ? ` · ${lightbox.slotLabel}` : ''}`
            : undefined
        }
        maxWidth="max-w-3xl"
      >
        {lightbox && (
          <div className="space-y-3">
            <div className="rounded-xl overflow-hidden bg-slate-950 max-h-[65vh] flex items-center justify-center">
              <AuthorizedImage
                src={lightbox.originalUrl}
                alt={lightbox.garmentName}
                className="max-h-[63vh] w-auto object-contain"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const id = lightbox.garmentId;
                  setLightbox(null);
                  onNavigate(`/barang/${id}`);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#0756B8] text-white text-xs font-semibold"
              >
                Buka Detail Album
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
        title="Hapus Foto"
        message="Foto akan dihapus secara lembut (soft delete) dan tercatat di audit log."
        confirmLabel="Hapus"
        danger
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
