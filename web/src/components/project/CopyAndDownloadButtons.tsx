import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { copyText, downloadTextFile } from '@/lib/textFile'

interface CopyAndDownloadButtonsProps {
  /** What the file is called in button names and messages, such as "diagram.json". */
  filename: string
  text: string
  mimeType: string
}

/** Copy and download for one text file. Both use what is in the editor, saved or not. */
export function CopyAndDownloadButtons({ filename, text, mimeType }: CopyAndDownloadButtonsProps) {
  const [message, setMessage] = useState('')
  const nothingToExport = text === ''

  async function copy() {
    try {
      await copyText(text)
      setMessage(`Copied ${filename}`)
    } catch {
      setMessage('Could not copy. Select the text and copy it by hand.')
    }
  }

  return (
    <>
      <Button type="button" variant="outline" disabled={nothingToExport} onClick={() => void copy()}>Copy</Button>
      <Button type="button" variant="outline" disabled={nothingToExport} onClick={() => { downloadTextFile(filename, text, mimeType); setMessage('') }}>
        Download {filename}
      </Button>
      <p className="text-[13px] text-muted-foreground" role="status">{message}</p>
    </>
  )
}
