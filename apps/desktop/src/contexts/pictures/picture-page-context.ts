import { createContext } from "react"

/**
 * The page of an issue or a pull request whose pictures show. Without one, as
 * in chats, a picture is only a link.
 */
export const PicturePageContext = createContext<string | undefined>(undefined)

/** Whether a picture is what a link shows, so a click follows the link. */
export const PictureLinkContext = createContext(false)
