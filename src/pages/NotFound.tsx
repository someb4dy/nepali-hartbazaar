import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/ui'

export function NotFound() {
  return (
    <div className="container-page py-20">
      <EmptyState
        title="We could not find that page"
        text="The link may be old, or the craft you are looking for may have moved."
        action={<Link to="/shop" className="btn-primary">Browse crafts</Link>}
      />
    </div>
  )
}
