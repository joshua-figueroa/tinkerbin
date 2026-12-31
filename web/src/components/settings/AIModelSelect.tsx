import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

interface AIModelSelectProps {
  id: string
  models: string[]
  value: string
  onChange: (model: string) => void
  disabled?: boolean
  error?: string
}

export function AIModelSelect({ id, models, value, onChange, disabled, error }: AIModelSelectProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Model</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full font-mono sm:w-72" aria-invalid={Boolean(error)} aria-describedby={`${id}-help`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {models.map((model) => <SelectItem key={model} value={model} className="font-mono">{model}</SelectItem>)}
        </SelectContent>
      </Select>
      {error && <p className="text-[13px] text-destructive" role="alert">{error}</p>}
      <p id={`${id}-help`} className="text-[13px] text-muted-foreground">
        The default is <span className="font-mono">{models[0]}</span>, the lowest-cost model.
      </p>
    </div>
  )
}
