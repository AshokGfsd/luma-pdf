import JSZip from 'jszip';
import { PACKAGE_FILES } from '../data/packageFiles';

export async function downloadPackageZip(): Promise<{ filename: string; byteSize: number }> {
  const zip = new JSZip();
  const root = zip.folder('luma-pdf');
  if (!root) {
    throw new Error('Failed to initialize ZIP archive folder.');
  }

  for (const file of PACKAGE_FILES) {
    root.file(file.path, file.content);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = 'luma-pdf-1.0.0.zip';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { filename, byteSize: blob.size };
}
