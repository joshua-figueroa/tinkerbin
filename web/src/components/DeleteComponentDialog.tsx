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

interface DeleteComponentDialogProps {
  componentName: string
  deleting: boolean
  onConfirm: () => void
}

/** The "Delete component" button together with the dialog that asks before deleting. */
export function DeleteComponentDialog({ componentName, deleting, onConfirm }: DeleteComponentDialogProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          className="border-destructive/30 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:border-destructive focus-visible:ring-destructive/20"
          type="button"
          variant="outline"
          disabled={deleting}
        >
          {deleting ? 'Deleting…' : 'Delete component'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="font-bold wrap-anywhere font-stretch-[108%]">Delete {componentName}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes it from your inventory. You can't undo this.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="bg-transparent">
          <AlertDialogCancel>Keep component</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? 'Deleting…' : 'Delete component'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
