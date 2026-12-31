import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { createViewerRouter } from '@/app/router'
import { createQueryClient } from '@/library/data/queries'
import { installEscapeCapture } from '@/ui-kit/escape-key'

import './index.css'

const root = document.getElementById('root')
if (!root) throw new Error('The viewer root element is missing.')
installEscapeCapture()
const queryClient = createQueryClient()
const router = createViewerRouter(queryClient)

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
