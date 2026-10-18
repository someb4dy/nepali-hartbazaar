import { Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { fetchWishlistProducts } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { EmptyState, ErrorState, Spinner } from '@/components/ui'
import { ProductGrid } from '@/components/product/ProductCard'

export default function Wishlist() {
  const { user } = useAuth()
  const { data, loading, error, reload } = useAsync(() => fetchWishlistProducts(user!.id), [user?.id])
  return (
    <div className="container-page py-12">
      <h1 className="text-4xl">My wishlist</h1>
      <div className="mt-8">
        {loading ? <Spinner label="Loading wishlist" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length
          ? <EmptyState title="Nothing saved yet" text="Tap the heart on any piece to keep it here." action={<Link className="btn-primary" to="/shop">Browse crafts</Link>} />
          : <ProductGrid items={data} />}
      </div>
    </div>
  )
}
