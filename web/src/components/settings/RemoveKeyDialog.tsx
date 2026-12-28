import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

interface RemoveKeyDialogProps {
  providerName: string
  disabled: boolean
  onConfirm: () => void
}

export function RemoveKeyDialog({ providerName, disabled, onConfirm }: RemoveKeyDialogProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>Remove key</Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="font-bold font-stretch-[108%]">Remove the {providerName} key?</AlertDialogTitle>
          <AlertDialogDescription>
            Tinkerbin can't use {providerName} until you add a key again. This doesn't cancel the key with the provider.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="bg-transparent">
          <AlertDialogCancel>Keep key</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>Remove key</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
