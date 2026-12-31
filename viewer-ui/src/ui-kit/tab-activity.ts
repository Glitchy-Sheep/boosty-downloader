import { createContext, useContext } from 'react'

/** Retained panes keep their layout while only the selected tab accepts input. */
export const TabActive = createContext(true)

export function useTabActive(): boolean {
  return useContext(TabActive)
}
