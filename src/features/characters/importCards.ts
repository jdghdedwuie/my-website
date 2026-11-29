import { isPng, parseCardBytes } from '@/core/st-parser';
import { saveImportedCharacter } from '@/db/repos';
import { compressImage } from '@/lib/image';
import type { CharacterRecord } from '@/types';

/** Импорт карточек SillyTavern (.json / .png). Ошибки по отдельным файлам не прерывают остальные. */
export async function importCardFiles(files: File[]): Promise<{ imported: CharacterRecord[]; errors: string[] }> {
  const imported: CharacterRecord[] = [];
  const errors: string[] = [];
  for (const f of files) {
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const parsed = parseCardBytes(bytes);
      imported.push(await saveImportedCharacter(parsed, isPng(bytes) ? await compressImage(f) : undefined));
    } catch (e) {
      errors.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { imported, errors };
}
