const REPOSITORY_NAME = "jralvarenga/rcode"

export const REPOSITORY = `https://github.com/${REPOSITORY_NAME}`
/** GitHub sends this to the list of releases while there is none. */
export const LATEST_RELEASE = `${REPOSITORY}/releases/latest`
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPOSITORY_NAME}/releases/latest`

/** T3 Code's website and its mobile apps, which work with rcode. */
export const T3_CODE = {
  site: "https://t3.codes/",
  ios: "https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824",
  android: "https://play.google.com/store/apps/details?id=com.t3tools.t3code",
}
