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
import { Link } from '@tanstack/react-router'
import type { ComponentProjectUse } from '@/api/types'
import { LoadingStatus } from '@/components/LoadingStatus'
import { Button } from '@/components/ui/button'

interface DeleteComponentDialogProps {
  componentName: string
  deleting: boolean
  /** Projects whose parts list includes this component. */
  projects: ComponentProjectUse[]
  onConfirm: () => void
}

const projectLinkClass = 'font-semibold text-foreground underline underline-offset-4'

function ProjectLinks({ projects }: { projects: ComponentProjectUse[] }) {
  return (
    <>
      {projects.map((project, index) => (
        <span key={project.id}>
          {index > 0 && (index === projects.length - 1 ? ' and ' : ', ')}
          <Link className={projectLinkClass} to="/projects/$projectId" params={{ projectId: project.id }}>{project.title}</Link>
        </span>
      ))}
    </>
  )
}

/**
 * The "Delete component" button together with the dialog that asks before deleting. While a
 * project holds parts taken from the component it can't be deleted, and the dialog says why.
 */
export function DeleteComponentDialog({ componentName, deleting, projects, onConfirm }: DeleteComponentDialogProps) {
  const holding = projects.filter((project) => project.holds_parts)
  const listing = projects.filter((project) => !project.holds_parts)
  if (holding.length > 0) {
    return (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            className="border-destructive/30 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:border-destructive focus-visible:ring-destructive/20"
            type="button"
            variant="outline"
          >
            Delete component
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent className="w-[calc(100%-2rem)]">
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="font-bold wrap-anywhere font-stretch-[108%]">{componentName} can't be deleted yet</AlertDialogTitle>
            <AlertDialogDescription>
              <ProjectLinks projects={holding} /> {holding.length === 1 ? 'holds' : 'hold'} parts from this component. Return them to stock from the project first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="bg-transparent">
            <AlertDialogCancel>Keep component</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    )
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          className="border-destructive/30 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:border-destructive focus-visible:ring-destructive/20"
          type="button"
          variant="outline"
          disabled={deleting}
        >
          {deleting ? <LoadingStatus label="Deleting…" size="inline" instead="Delete component" /> : 'Delete component'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="font-bold wrap-anywhere font-stretch-[108%]">Delete {componentName}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes it from your inventory. You can't undo this.
            {listing.length > 0 && (
              <>
                {' '}It is on the parts list of <ProjectLinks projects={listing} />. There it will become a part to buy.
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="bg-transparent">
          <AlertDialogCancel>Keep component</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? <LoadingStatus label="Deleting…" size="inline" instead="Delete component" /> : 'Delete component'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
