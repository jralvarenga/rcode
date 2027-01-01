import { create } from "zustand"

/** A picture as the viewer shows it. */
export type ViewedPicture = {
  url: string
  /** Where it is, to open it in the browser. */
  href: string
  alt: string
}

type Viewer = { pictures: ViewedPicture[]; index: number; isOpen: boolean }

/** What the window's one picture viewer shows. */
export const usePictureViewer = create<Viewer>()(() => ({
  pictures: [],
  index: 0,
  isOpen: false,
}))

/**
 * Opens the viewer on the picture that was clicked, with every other picture
 * of the same page around it, in the order they are read.
 */
export function viewPicture(clicked: HTMLElement): void {
  const page = clicked.closest("main") ?? document.body
  const elements = Array.from(
    page.querySelectorAll<HTMLElement>("[data-picture]")
  ).filter((element) => element === clicked || element.offsetParent !== null)
  const pictures = elements.map(({ dataset, firstElementChild }) => ({
    url: (firstElementChild as HTMLImageElement).src,
    href: dataset.picture ?? "",
    alt: dataset.alt ?? "",
  }))
  usePictureViewer.setState({
    pictures,
    index: Math.max(0, elements.indexOf(clicked)),
    isOpen: true,
  })
}

export function closeViewer(): void {
  usePictureViewer.setState({ isOpen: false })
}

/** Goes to another picture, and stays at the first and the last. */
export function showPicture(index: number): void {
  usePictureViewer.setState(({ pictures }) => ({
    index: Math.min(Math.max(index, 0), pictures.length - 1),
  }))
}
