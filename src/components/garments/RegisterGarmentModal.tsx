import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Minus, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../../lib/api.ts';
import { prepareCompressedImageAndThumb } from '../../lib/image-utils.ts';
import { PHOTO_TYPE_LABELS } from '../../lib/labels.ts';
import type { AlbumLineItem, PhotoType } from '../../shared/types.ts';
import { Modal } from '../ui/Primitives.tsx';

const garmentSchema = z.object({
  orderId: z.string().min(1, 'Pilih pesanan terlebih dahulu'),
  templateCode: z.string().min(1, 'Pilih alur layanan'),
  garmentName: z.string().optional(),
  category: z.string().min(2, 'Kategori wajib diisi'),
  color: z.string().optional(),
  physicalTagNumber: z.string().min(1, 'Nomor tag fisik wajib diisi'),
  initialCondition: z.string().min(2, 'Kondisi awal wajib diisi'),
  stainDescription: z.string().optional(),
  specialInstructions: z.string().optional(),
});

type GarmentFormValues = z.infer<typeof garmentSchema>;

interface QueuedSlotPhoto {
  id: string;
  file: File;
  previewUrl: string;
  photoType: PhotoType;
  caption: string;
}

interface AlbumColumnDraft {
  slotKey: string;
  label: string;
  quantity: number;
  color: string;
  notes: string;
  photos: QueuedSlotPhoto[];
}

const PRESET_GARMENT_TYPES = [
  'Baju / Kaos',
  'Kemeja',
  'Celana',
  'Jaket / Blazer',
  'Gaun / Dress',
  'Kebaya',
  'Handuk',
  'Sprei',
  'Sarung Bantal',
  'Selimut / Duvet',
  'Gorden',
];

function createEmptyColumn(index: number, label = ''): AlbumColumnDraft {
  return {
    slotKey: `col-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 5)}`,
    label,
    quantity: 1,
    color: '',
    notes: '',
    photos: [],
  };
}

export function RegisterGarmentModal({
  open,
  onClose,
  defaultOrderId,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  defaultOrderId?: string;
  onSuccess?: (garmentId: string) => void;
}) {
  const { notify } = useAuth();
  const queryClient = useQueryClient();
  const [columns, setColumns] = useState<AlbumColumnDraft[]>(() => [createEmptyColumn(1, 'Baju / Kaos')]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [showAdvancedCondition, setShowAdvancedCondition] = useState(false);

  const { data: templates } = useQuery({
    queryKey: ['workflow-templates'],
    queryFn: async () => {
      const res = await apiFetch<
        Array<{ id: string; code: string; name: string; description: string | null }>
      >('/api/v1/workflow-templates');
      return res.data;
    },
    enabled: open,
  });

  const { data: activeOrders } = useQuery({
    queryKey: ['orders-select-list'],
    queryFn: async () => {
      const res = await apiFetch<
        Array<{ id: string; orderCode: string; customerName: string }>
      >('/api/v1/orders?page=1&perPage=100&status=ALL_ACTIVE');
      return res.data;
    },
    enabled: open && !defaultOrderId,
  });

  const form = useForm<GarmentFormValues>({
    resolver: zodResolver(garmentSchema),
    defaultValues: {
      orderId: defaultOrderId || '',
      templateCode: 'FULL_DETAILING',
      garmentName: '',
      category: 'Pakaian Harian',
      color: 'Campuran',
      physicalTagNumber: '',
      initialCondition: 'Baik, perlu pembersihan detailing',
      stainDescription: '',
      specialInstructions: '',
    },
  });

  const summary = useMemo(() => {
    const validCols = columns.filter((c) => c.label.trim().length > 0);
    const totalPieces = validCols.reduce((sum, c) => sum + Math.max(1, c.quantity), 0);
    const totalPhotos = columns.reduce((sum, c) => sum + c.photos.length, 0);
    return { validCols, totalPieces, totalPhotos };
  }, [columns]);

  const handlePresetClick = (presetLabel: string) => {
    setColumns((prev) => {
      const existingIdx = prev.findIndex(
        (c) => c.label.trim().toLowerCase() === presetLabel.toLowerCase()
      );
      if (existingIdx !== -1) {
        return prev.map((c, idx) =>
          idx === existingIdx ? { ...c, quantity: Math.min(999, c.quantity + 1) } : c
        );
      }
      const emptyIdx = prev.findIndex((c) => c.label.trim() === '');
      if (emptyIdx !== -1) {
        return prev.map((c, idx) =>
          idx === emptyIdx ? { ...c, label: presetLabel, quantity: Math.max(1, c.quantity) } : c
        );
      }
      return [...prev, createEmptyColumn(prev.length + 1, presetLabel)];
    });
  };

  const addColumn = () => {
    setColumns((prev) => [...prev, createEmptyColumn(prev.length + 1)]);
  };

  const removeColumn = (slotKey: string) => {
    setColumns((prev) => {
      if (prev.length <= 1) return prev;
      const target = prev.find((c) => c.slotKey === slotKey);
      if (target) {
        target.photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      }
      return prev.filter((c) => c.slotKey !== slotKey);
    });
  };

  const updateColumn = (slotKey: string, patch: Partial<AlbumColumnDraft>) => {
    setColumns((prev) => prev.map((c) => (c.slotKey === slotKey ? { ...c, ...patch } : c)));
  };

  const handleSelectColumnFiles = (slotKey: string, files: FileList | null) => {
    if (!files) return;
    const picked: QueuedSlotPhoto[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      picked.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        photoType: 'FRONT',
        caption: '',
      });
    }
    if (!picked.length) return;
    setColumns((prev) =>
      prev.map((c) => (c.slotKey === slotKey ? { ...c, photos: [...c.photos, ...picked] } : c))
    );
  };

  const removeSlotPhoto = (slotKey: string, photoId: string) => {
    setColumns((prev) =>
      prev.map((c) => {
        if (c.slotKey !== slotKey) return c;
        const target = c.photos.find((p) => p.id === photoId);
        if (target) URL.revokeObjectURL(target.previewUrl);
        return { ...c, photos: c.photos.filter((p) => p.id !== photoId) };
      })
    );
  };

  const updateSlotPhoto = (slotKey: string, photoId: string, patch: Partial<QueuedSlotPhoto>) => {
    setColumns((prev) =>
      prev.map((c) =>
        c.slotKey !== slotKey
          ? c
          : {
              ...c,
              photos: c.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)),
            }
      )
    );
  };

  const createMutation = useMutation({
    mutationFn: async (values: GarmentFormValues) => {
      const validCols = columns
        .map((c) => ({ ...c, label: c.label.trim() }))
        .filter((c) => c.label.length > 0);

      if (!validCols.length) {
        throw new Error('Isi minimal 1 jenis barang pada kolom album.');
      }

      const albumItems: AlbumLineItem[] = validCols.map((c, idx) => ({
        slotKey: `col-${idx + 1}`,
        label: c.label,
        quantity: Math.max(1, Math.min(999, Math.round(c.quantity || 1))),
        color: c.color.trim() || null,
        notes: c.notes.trim() || null,
      }));

      const totalQuantity = albumItems.reduce((sum, item) => sum + item.quantity, 0);
      const autoTitle =
        albumItems
          .slice(0, 3)
          .map((item) => `${item.label} (${item.quantity})`)
          .join(', ') + (albumItems.length > 3 ? ` +${albumItems.length - 3} jenis` : '');

      const garmentName = values.garmentName?.trim() || autoTitle;
      const garmentType = albumItems[0].label;
      const resolvedColor =
        values.color?.trim() ||
        albumItems.map((i) => i.color).filter(Boolean).slice(0, 2).join(', ') ||
        'Campuran';

      const res = await apiFetch<{ id: string }>('/api/v1/garments', {
        method: 'POST',
        body: JSON.stringify({
          orderId: defaultOrderId || values.orderId,
          templateCode: values.templateCode,
          garmentName,
          category: values.category,
          garmentType,
          quantity: totalQuantity,
          albumItems,
          color: resolvedColor,
          physicalTagNumber: values.physicalTagNumber.trim(),
          initialCondition: values.initialCondition.trim(),
          stainDescription: values.stainDescription?.trim() || null,
          specialInstructions: values.specialInstructions?.trim() || null,
        }),
      });
      const garmentId = res.data.id;

      const photoJobs: Array<{
        slotKey: string;
        slotLabel: string;
        photo: QueuedSlotPhoto;
      }> = [];

      validCols.forEach((col, idx) => {
        const normalizedKey = `col-${idx + 1}`;
        const slotLabel = `Kolom ${idx + 1} · ${col.label} (${col.quantity} pcs)`;
        for (const p of col.photos) {
          photoJobs.push({ slotKey: normalizedKey, slotLabel, photo: p });
        }
      });

      if (photoJobs.length > 0) {
        setUploadingPhotos(true);
        for (const job of photoJobs) {
          const { originalBlob, thumbnailBlob } = await prepareCompressedImageAndThumb(
            job.photo.file
          );
          const fd = new FormData();
          fd.append('file', originalBlob, job.photo.file.name);
          fd.append('thumbnail', thumbnailBlob, `thumb_${job.photo.file.name}.webp`);
          fd.append('photoType', job.photo.photoType);
          fd.append('albumSlotKey', job.slotKey);
          fd.append('albumSlotLabel', job.slotLabel);
          if (job.photo.caption.trim()) {
            fd.append('caption', job.photo.caption.trim());
          }
          await apiFetch(`/api/v1/garments/${garmentId}/photos`, {
            method: 'POST',
            body: fd,
          });
        }
      }

      return garmentId;
    },
    onSuccess: (garmentId) => {
      setUploadingPhotos(false);
      columns.forEach((c) => c.photos.forEach((p) => URL.revokeObjectURL(p.previewUrl)));
      setColumns([createEmptyColumn(1, 'Baju / Kaos')]);
      setShowAdvancedCondition(false);
      form.reset({
        orderId: defaultOrderId || '',
        templateCode: 'FULL_DETAILING',
        garmentName: '',
        category: 'Pakaian Harian',
        color: 'Campuran',
        physicalTagNumber: '',
        initialCondition: 'Baik, perlu pembersihan detailing',
        stainDescription: '',
        specialInstructions: '',
      });
      queryClient.invalidateQueries({ queryKey: ['garments'] });
      queryClient.invalidateQueries({ queryKey: ['order-detail'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      queryClient.invalidateQueries({ queryKey: ['photo-albums'] });
      queryClient.invalidateQueries({ queryKey: ['photo-gallery'] });
      notify('success', 'Album barang & foto per kolom berhasil disimpan.');
      onClose();
      if (onSuccess) onSuccess(garmentId);
    },
    onError: (err) => {
      setUploadingPhotos(false);
      notify(
        'error',
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Gagal mendaftarkan album barang.'
      );
    },
  });

  const watchedTag = form.watch('physicalTagNumber');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Daftarkan Album Barang & Foto"
      subtitle="1 tag fisik dipakai bersama untuk satu album/paket. Pilih jenis pakaian, jumlah pcs, dan unggah foto langsung di tiap kolom."
      maxWidth="max-w-3xl"
    >
      <form
        onSubmit={form.handleSubmit((vals) => createMutation.mutate(vals))}
        className="space-y-4"
      >
        {!defaultOrderId && (
          <div>
            <label className="block text-xs font-semibold text-[#12345A] mb-1">
              Pesanan Induk *
            </label>
            <select
              {...form.register('orderId')}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-[#0756B8]"
            >
              <option value="">-- Pilih Pesanan Aktif --</option>
              {activeOrders?.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderCode} — {o.customerName}
                </option>
              ))}
            </select>
            {form.formState.errors.orderId && (
              <p className="mt-1 text-xs text-red-600">{form.formState.errors.orderId.message}</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#12345A] mb-1">
              Tag Fisik Bersama (ALMOS) *
            </label>
            <input
              {...form.register('physicalTagNumber')}
              placeholder="Contoh: VILLA-LAS"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 font-mono text-sm uppercase focus:outline-none focus:border-[#0756B8]"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Dipakai bersama untuk seluruh {summary.totalPieces || 1} pcs dalam album ini.
            </p>
            {form.formState.errors.physicalTagNumber && (
              <p className="mt-1 text-xs text-red-600">
                {form.formState.errors.physicalTagNumber.message}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#12345A] mb-1">
              Alur Layanan / Divisi *
            </label>
            <select
              {...form.register('templateCode')}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-[#0756B8]"
            >
              {templates?.map((t) => (
                <option key={t.id} value={t.code}>
                  {t.name}
                </option>
              )) || <option value="FULL_DETAILING">Full Detailing (Spotting → Ironing → Packing)</option>}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-[#12345A] mb-1">
              Nama Album / Paket (Opsional)
            </label>
            <input
              {...form.register('garmentName')}
              placeholder="Otomatis dari rincian item jika dikosongkan"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0756B8]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#12345A] mb-1">
              Kategori Utama *
            </label>
            <select
              {...form.register('category')}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:border-[#0756B8]"
            >
              <option value="Pakaian Harian">Pakaian Harian</option>
              <option value="Linen Hotel & Villa">Linen Hotel & Villa</option>
              <option value="Pakaian Formal">Pakaian Formal</option>
              <option value="Busana Adat & Kebaya">Busana Adat & Kebaya</option>
              <option value="Aksesoris & Lainnya">Aksesoris & Lainnya</option>
            </select>
          </div>
        </div>

        {/* Quick Preset Chips */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#12345A]">
            Pilih Cepat Jenis Barang (klik untuk tambah atau +1 pcs):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {PRESET_GARMENT_TYPES.map((preset) => {
              const matched = columns.find(
                (c) => c.label.trim().toLowerCase() === preset.toLowerCase()
              );
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    matched
                      ? 'bg-[#EAF3FF] border-[#0756B8] text-[#0756B8]'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#0756B8]/50 hover:text-[#0756B8]'
                  }`}
                >
                  {preset}
                  {matched ? ` (${matched.quantity})` : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Album Columns + Inline Column Photo Uploads */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#12345A]">
              Daftar Kolom Barang & Foto ({columns.length} kolom)
            </p>
            <button
              type="button"
              onClick={addColumn}
              className="text-xs font-semibold text-[#0756B8] hover:underline inline-flex items-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambah Kolom Baru
            </button>
          </div>

          {columns.map((col, idx) => (
            <div
              key={col.slotKey}
              className="rounded-2xl border border-slate-200 bg-[#F8FAFD] p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0756B8] font-mono">
                  Kolom {idx + 1}
                </span>
                {columns.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeColumn(col.slotKey)}
                    className="text-xs text-slate-400 hover:text-red-600 inline-flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus Kolom
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Jenis Pakaian *
                  </label>
                  <input
                    value={col.label}
                    onChange={(e) => updateColumn(col.slotKey, { label: e.target.value })}
                    placeholder="Contoh: Baju / Kemeja / Handuk"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#0756B8]"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Jumlah (pcs) *
                  </label>
                  <div className="flex items-center h-10 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        updateColumn(col.slotKey, { quantity: Math.max(1, col.quantity - 1) })
                      }
                      className="h-full px-2.5 text-slate-600 hover:bg-slate-100"
                      aria-label="Kurangi jumlah"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={col.quantity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateColumn(col.slotKey, {
                          quantity: Number.isFinite(val) && val >= 1 ? Math.min(999, val) : 1,
                        });
                      }}
                      className="w-full text-center font-mono text-sm font-bold text-[#12345A] focus:outline-none tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateColumn(col.slotKey, { quantity: Math.min(999, col.quantity + 1) })
                      }
                      className="h-full px-2.5 text-slate-600 hover:bg-slate-100"
                      aria-label="Tambah jumlah"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Warna / Catatan Singkat
                  </label>
                  <input
                    value={col.color}
                    onChange={(e) => updateColumn(col.slotKey, { color: e.target.value })}
                    placeholder="Putih / Motif / Campur"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:border-[#0756B8]"
                  />
                </div>
              </div>

              {/* Per-column Photo Upload directly under this column */}
              <div className="rounded-xl border border-dashed border-[#0756B8]/35 bg-white p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#12345A]">
                    Foto Kolom {idx + 1}
                    {col.label.trim() ? ` — ${col.label.trim()}` : ''} ({col.photos.length} foto)
                  </p>
                  <label className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#EAF3FF] text-[#0756B8] hover:bg-[#dbeafe] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                    <Camera className="h-3.5 w-3.5" />
                    Pilih Foto Kolom {idx + 1}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      onChange={(e) => {
                        handleSelectColumnFiles(col.slotKey, e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                {col.photos.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {col.photos.map((qp) => (
                      <div
                        key={qp.id}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-[#F8FAFD] p-1.5"
                      >
                        <img
                          src={qp.previewUrl}
                          alt="Pratinjau foto"
                          className="h-12 w-12 rounded-md object-cover shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-1">
                          <select
                            value={qp.photoType}
                            onChange={(e) =>
                              updateSlotPhoto(col.slotKey, qp.id, {
                                photoType: e.target.value as PhotoType,
                              })
                            }
                            className="w-full h-7 px-1.5 rounded border border-slate-200 text-[11px] bg-white"
                          >
                            {Object.entries(PHOTO_TYPE_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                          <input
                            value={qp.caption}
                            onChange={(e) =>
                              updateSlotPhoto(col.slotKey, qp.id, { caption: e.target.value })
                            }
                            placeholder="Keterangan foto..."
                            className="w-full h-6 px-1.5 rounded border border-slate-200 text-[11px] bg-white"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeSlotPhoto(col.slotKey, qp.id)}
                          className="p-1 rounded text-slate-400 hover:text-red-600"
                          aria-label="Hapus foto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addColumn}
            className="w-full min-h-[42px] rounded-xl border border-dashed border-slate-300 text-xs font-semibold text-[#0756B8] hover:border-[#0756B8] hover:bg-[#EAF3FF]/40 inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="h-4 w-4" />
            Tambah Kolom Barang & Foto
          </button>
        </div>

        {/* Optional condition & notes toggle */}
        <div className="rounded-xl border border-slate-200 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#12345A]">
              Kondisi Awal & Catatan Noda / Instruksi
            </span>
            <button
              type="button"
              onClick={() => setShowAdvancedCondition((v) => !v)}
              className="text-xs font-semibold text-[#0756B8] hover:underline"
            >
              {showAdvancedCondition ? 'Sembunyikan' : 'Ubah Kondisi / Noda'}
            </button>
          </div>
          {showAdvancedCondition && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Kondisi Awal *
                  </label>
                  <input
                    {...form.register('initialCondition')}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Warna Dominan
                  </label>
                  <input
                    {...form.register('color')}
                    placeholder="Campuran / Putih / Hitam"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Deskripsi Noda
                  </label>
                  <textarea
                    rows={2}
                    {...form.register('stainDescription')}
                    placeholder="Lokasi & jenis noda (jika ada)"
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Instruksi Penanganan Khusus
                  </label>
                  <textarea
                    rows={2}
                    {...form.register('specialInstructions')}
                    placeholder="Contoh: Pisahkan putih & warna, steam saja"
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Album Summary & Actions */}
        <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs font-medium text-[#12345A] font-mono tabular-nums">
            1 Album · {summary.totalPieces} pcs · {summary.validCols.length} kolom · Tag:{' '}
            <span className="font-bold text-[#0756B8]">{watchedTag?.trim() || '—'}</span> ·{' '}
            {summary.totalPhotos} foto
          </p>

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending || uploadingPhotos || summary.validCols.length === 0}
              className="min-h-[44px] px-5 rounded-xl bg-[#0756B8] hover:bg-[#064596] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Plus className="h-4 w-4" />
              {uploadingPhotos
                ? 'Mengunggah Foto...'
                : createMutation.isPending
                ? 'Menyimpan Album...'
                : 'Simpan Album & Masuk Antrean'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
