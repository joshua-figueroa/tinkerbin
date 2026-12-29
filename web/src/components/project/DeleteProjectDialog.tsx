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
import { LoadingStatus } from '@/components/LoadingStatus'

interface DeleteProjectDialogProps {
  projectTitle: string
  holdsParts: boolean
  deleting: boolean
  /** `returnParts` is undefined when the project holds nothing, so there was nothing to ask. */
  onConfirm: (returnParts?: boolean) => void
}

/** The "Delete project" button and its dialog. A project that holds parts asks what to do with them. */
export function DeleteProjectDialog({ projectTitle, holdsParts, deleting, onConfirm }: DeleteProjectDialogProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          className="border-destructive/30 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:border-destructive focus-visible:ring-destructive/20"
          type="button"
          variant="outline"
          disabled={deleting}
        >
          {deleting ? <LoadingStatus label="Deleting…" size="inline" instead="Delete project" /> : 'Delete project'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="font-bold wrap-anywhere font-stretch-[108%]">Delete {projectTitle}?</AlertDialogTitle>
          <AlertDialogDescription>
            {holdsParts
              ? 'This project holds parts from stock. Return them if they are going back in the drawer, or delete without returning if they were used up. You can\'t undo this.'
              : 'This removes the project and its parts list. Stock is not changed. You can\'t undo this.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="bg-transparent">
          <AlertDialogCancel>Keep project</AlertDialogCancel>
          {holdsParts ? (
            <>
              <AlertDialogAction variant="destructive" disabled={deleting} onClick={() => onConfirm(false)}>
                Delete without returning
              </AlertDialogAction>
              <AlertDialogAction disabled={deleting} onClick={() => onConfirm(true)}>
                Return parts and delete
              </AlertDialogAction>
            </>
          ) : (
            <AlertDialogAction variant="destructive" disabled={deleting} onClick={() => onConfirm()}>
              Delete project
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
