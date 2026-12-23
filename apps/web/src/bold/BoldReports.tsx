import { BoldUsage } from './BoldUsage.tsx'
import './agent-page/agent-head.css'

// RT.U1-6: Reports is its own rail page. It wears the Settings page's classes, where the usage screen's styles live.
export function BoldReportsPage() {
  return (
    <div className="page bold-settings-page bold-reports" data-ui-page="reports">
      <BoldUsage />
    </div>
  )
}
