/** Files a person opens to look at: pages, pictures, documents and tables. Told by the name, on both sides. */
const TO_OPEN =
  /\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|markdown|docx?|odt|rtf|pptx?|odp|xlsx?|ods|csv|tsv)$/i

export const isFileToOpen = (name: string): boolean => TO_OPEN.test(name)
