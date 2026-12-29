import { Maximize2Icon, Minimize2Icon } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'

interface EditorFullScreen {
  fullScreen: boolean
  toggle: () => void
  leave: () => void
}

const EditorFullScreenContext = createContext<EditorFullScreen | null>(null)

export const EditorFullScreenProvider = EditorFullScreenContext.Provider

/**
 * Whether the diagram editor fills the screen with its tools and canvas. The whole page goes
 * into the browser's full screen, not the editor alone, so that menus opened from the tools still
 * show. Where the browser has no full screen, as on an iPhone, the editor fills the window.
 */
export function useEditorFullScreen(): EditorFullScreen {
  const [fullScreen, setFullScreen] = useState(false)

  useEffect(() => {
    // Escape leaves the browser's full screen without telling the page any other way.
    const followBrowser = () => { if (document.fullscreenElement === null) setFullScreen(false) }
    document.addEventListener('fullscreenchange', followBrowser)
    return () => document.removeEventListener('fullscreenchange', followBrowser)
  }, [])

  const leave = useCallback(() => {
    setFullScreen(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  }, [])

  const toggle = useCallback(() => {
    if (fullScreen) {
      leave()
      return
    }
    setFullScreen(true)
    // A refusal leaves the editor filling the window, which is the next best thing.
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [fullScreen, leave])

  return useMemo(() => ({ fullScreen, toggle, leave }), [fullScreen, toggle, leave])
}

/** Sits in the canvas's zoom control. Shows nothing outside the editor. */
export function EditorFullScreenButton() {
  const editor = useContext(EditorFullScreenContext)
  if (!editor) return null
  const label = editor.fullScreen ? 'Exit full screen' : 'Full screen'
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={editor.toggle}>
      {editor.fullScreen ? <Minimize2Icon /> : <Maximize2Icon />}
    </Button>
  )
}

/** Rendered inside the editor, so that closing it also leaves full screen. */
export function LeaveFullScreenOnClose() {
  const editor = useContext(EditorFullScreenContext)
  const leave = editor?.leave
  useEffect(() => leave, [leave])
  return null
}
