import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { chooseTheme, useTheme } from '@/lib/theme'

/** The sun or moon button in the header. It shows the theme a click would switch to. */
export function ThemeSwitcher() {
  const theme = useTheme()
  const other = theme === 'dark' ? 'light' : 'dark'
  const label = `Switch to ${other} theme`
  return (
    <Button type="button" variant="outline" size="icon-lg" className="size-[34px]" aria-label={label} title={label} onClick={() => chooseTheme(other)}>
      {other === 'dark' ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
    </Button>
  )
}
