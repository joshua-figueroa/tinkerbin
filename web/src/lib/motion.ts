/** Something that has just been added to the page. Pages, tab panels and messages get this from index.css already. */
export const appear = 'animate-appear'

/** Rows in a table or list, which a transform would knock out of line. */
export const fadeIn = 'animate-in fade-in duration-200'

/** The backdrop of a Radix dialog. Also for a dialog whose contents measure themselves, which a zoom would throw off. */
export const overlayMotion = 'duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0'

export const dialogMotion = `${overlayMotion} data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95`
