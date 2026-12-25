import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/auth/AuthContext'
import { OrgPicker } from '@/components/auth/org-picker'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/components/ui/toast'
import { saveTabs } from '@/lib/client-tabs-storage'

function SelectOrg() {
  const { user, org, memberships, loading, setOrg } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [pending, setPending] = useState(false)

  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (org) return <Navigate to="/home" replace />

  // Zero memberships: a platform owner before the first organization exists,
  // or anyone whose last membership was deactivated while signed in.
  if (memberships.length === 0) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
        <Card className="w-full max-w-sm">
          <CardHeader className="text-center">
            <CardTitle className="text-xl">No organization yet</CardTitle>
            <CardDescription>
              {user.isPlatformOwner
                ? 'Create an organization to get started.'
                : "Your account isn't in any organization. Ask an admin for an invite."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {user.isPlatformOwner && (
              <Button asChild>
                <Link to="/platform">Create an organization</Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to="/logout">Log out</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  // One membership still shows the picker. Login binds a sole membership, but
  // one gained after login leaves the session unbound, and /home would send an
  // unbound session straight back here.

  async function handleSelect(orgId: string) {
    setPending(true)
    try {
      await setOrg(orgId)
      queryClient.clear()
      saveTabs([])
      navigate('/home')
    } catch {
      toast.error("Couldn't switch organizations. Please try again.")
      setPending(false)
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">Choose an organization</CardTitle>
          <CardDescription>Select which organization to work in.</CardDescription>
        </CardHeader>
        <CardContent>
          <OrgPicker memberships={memberships} onSelect={handleSelect} pending={pending} />
        </CardContent>
      </Card>
    </div>
  )
}

export default SelectOrg
