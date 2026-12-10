import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { AppError } from '@shared/ipc/errors'
import type { FileSaver } from './fileSaver'

/**
 * Saves with the operating system's save dialog. Nothing is written until the
 * person picks a place, and the app never chooses a path on its own.
 */
export function createElectronFileSaver(): FileSaver {
  const save = async (
    suggestedName: string,
    content: string | Uint8Array,
    filter: { name: string; extensions: string[] }
  ): Promise<{ fileName: string } | null> => {
    const window = BrowserWindow.getFocusedWindow()
    const options = { title: 'Save report', defaultPath: suggestedName, filters: [filter] }
    const chosen = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (chosen.canceled || !chosen.filePath) return null
    try {
      if (typeof content === 'string') await writeFile(chosen.filePath, content, 'utf8')
      else await writeFile(chosen.filePath, content)
    } catch {
      throw new AppError(
        'CONFLICT',
        'The file could not be saved. Check that the folder can be written to and that a file with that name is not open in another program.'
      )
    }
    return { fileName: basename(chosen.filePath) }
  }
  return {
    saveText: (suggestedName, content) =>
      save(suggestedName, content, { name: 'CSV file (opens in Excel)', extensions: ['csv'] }),
    saveBinary: (suggestedName, content, kind) =>
      save(suggestedName, content, { name: kind.label, extensions: [kind.extension] })
  }
}
