'use client'
import { CaptureReceiptPanel, type ReceiptResult } from '@/app/components/capture/CaptureReceiptPanel'

import React, { useState, lazy, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useAuth } from '@/app/lib/auth/AuthContext'
import ProtectedRoute from '@/app/components/auth/ProtectedRoute'
import Breadcrumbs from '@/app/components/Breadcrumbs'
import ExportDialog from '@/app/components/ExportDialog'
import OfflineQueueStatus from '@/app/components/OfflineQueueStatus'
import { MealUploadResponse, DailyTargets } from '@/app/lib/types/food-tracking'
import { getWeekStart, getLocalDate } from '@/app/lib/timezone-utils'

// Lazy load heavy components to improve initial page load
const DailyProgressView = lazy(() => import('@/app/components/DailyProgressView'))
const WeeklyAdherenceView = lazy(() => import('@/app/components/WeeklyAdherenceView'))
const MealInputEnhanced = lazy(() => import('@/app/components/MealInputEnhanced'))
const TargetManagement = lazy(() => import('@/app/components/TargetManagement'))

// Loading component for lazy-loaded components
const ComponentLoader = ({ children }: { children: string }) => (
  <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm border border-gray-200 dark:border-gray-700">
    <div className="flex items-center justify-center py-12">
      <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--accent-line)] mr-3"></div>
      <span className="text-gray-600 dark:text-gray-400">Loading {children}...</span>
    </div>
  </div>
)

export default function FoodProgressPage() {
  return (
    <Suspense fallback={<ComponentLoader>Food Progress</ComponentLoader>}>
      <FoodProgressContent />
    </Suspense>
  )
}

function FoodProgressContent() {
  const { user, profile } = useAuth()
  const searchParams = useSearchParams()
  const viewParam = searchParams.get('view')
  const ownedProfile = user && profile?.userId === user.id ? profile : null
  const weightKg = ownedProfile?.bodyMetrics.weight_kg
  const imperial = ownedProfile?.preferences.units === 'imperial'
  const reportedWeight = typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(imperial ? weightKg * 2.2046226218 : weightKg)
      + (imperial ? ' lb' : ' kg')
    : null

  const [currentView, setCurrentView] = useState<'daily' | 'weekly' | 'camera' | 'targets'>('daily')
  const [selectedDate, setSelectedDate] = useState(new Date())
  const [targets, setTargets] = useState<DailyTargets | null>(null)
  const [showExport, setShowExport] = useState(false)
  const [mealInputError, setMealInputError] = useState<string | null>(null)

  // Sync tab state from URL search params (works reliably in production)
  React.useEffect(() => {
    if (viewParam === 'camera' || viewParam === 'targets' || viewParam === 'weekly' || viewParam === 'daily') {
      setCurrentView(viewParam)
    }
  }, [viewParam])

  // Keyboard shortcuts for navigation
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Only handle shortcuts when not in an input field
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return
      }

      switch (event.key) {
        case '1':
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            setCurrentView('daily')
          }
          break
        case '2':
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            setCurrentView('weekly')
          }
          break
        case '3':
        case 't':
          if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            setCurrentView('targets')
          }
          break
        case 'Escape':
          if (currentView === 'camera' || currentView === 'targets') {
            event.preventDefault()
            handleBackToDaily()
          }
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentView])

  const handleDateSelect = (date: Date) => {
    setSelectedDate(date)
    setCurrentView('daily')
  }

  const handleAddMeal = () => {
    // Use the camera view which has full refinement flow
    setMealInputError(null)
    setCurrentView('camera')
  }

  const [captureResult, setCaptureResult] = useState<ReceiptResult | null>(null)

  const handlePhotoUploadComplete = (response: MealUploadResponse) => {
    if (response.state === 'queued' || response.analysisStatus === 'processing') return
    setCaptureResult(response)
    // After confirmed save, return to daily view and refresh canonical data
    setMealInputError(null)
    setCurrentView('daily')
    // The DailyProgressView will automatically refresh when it mounts
  }

  const handleTargetsUpdated = (updatedTargets: DailyTargets) => {
    setTargets(updatedTargets)
    // Return to daily view to see updated progress
    setCurrentView('daily')
  }

  const handleCameraError = (error: string) => {
    console.error('Meal input error:', error)
    setMealInputError(error)
  }

  const handleBackToDaily = () => {
    setCurrentView('daily')
  }

  const getBreadcrumbs = () => {
    const breadcrumbs = [
      { label: 'Dashboard', href: '/dashboard' },
      { label: 'Nutrition', href: '/food-progress' }
    ]

    if (currentView === 'camera') {
      breadcrumbs.push({ label: 'Add Meal', current: true } as any)
    } else if (currentView === 'weekly') {
      breadcrumbs.push({ label: 'Week', current: true } as any)
    } else if (currentView === 'targets') {
      breadcrumbs.push({ label: 'Manage Targets', current: true } as any)
    } else {
      breadcrumbs.push({ label: 'Day', current: true } as any)
    }

    return breadcrumbs
  }

  const formatDateForTitle = (date: Date) => {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(date)
  }

  const formatWeekForTitle = (weekStart: Date) => {
    const weekEnd = new Date(weekStart)
    weekEnd.setDate(weekStart.getDate() + 6)
    
    const startStr = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric'
    }).format(weekStart)
    
    const endStr = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(weekEnd)
    
    return `${startStr} - ${endStr}`
  }

  return (
    <ProtectedRoute requireOnboarding={true}>
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-8">
        {/* Breadcrumbs - Hidden on mobile to save space */}
        <div className="mb-3 sm:mb-4 hidden sm:block">
          <Breadcrumbs items={getBreadcrumbs()} />
        </div>

        {/* Mobile-First Page Title */}
        <div className="mb-4 sm:mb-6">
          <div className="flex items-center justify-between">
            <h1 className="text-xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100">
              {currentView === 'camera' ? 'Log a meal' :
               currentView === 'weekly' ? `Weekly Progress` :
               currentView === 'targets' ? 'Manage Targets' :
               'Nutrition'}
            </h1>
            {currentView !== 'camera' && <details className="relative">
              <summary className="app-secondary cursor-pointer">More</summary>
              <div className="app-panel absolute right-0 z-10 mt-2 min-w-44 p-2">
                <button type="button" className="app-secondary w-full" onClick={() => setCurrentView('targets')}>Manage targets</button>
                <button type="button" className="app-secondary mt-2 w-full" onClick={() => setShowExport(true)}>Export meals</button>
              </div>
            </details>}
          </div>

          <ExportDialog isOpen={showExport} onClose={() => setShowExport(false)} defaultDataType="meals" />
          {currentView === 'daily' && (
            <p className="text-gray-600 dark:text-gray-400 mt-1 text-sm sm:text-base">{formatDateForTitle(selectedDate)}</p>
          )}
          {currentView === 'weekly' && (
            <p className="text-gray-600 dark:text-gray-400 mt-1 text-sm sm:text-base">{formatWeekForTitle(getWeekStart(selectedDate))}</p>
          )}
          {currentView === 'targets' && (
            <p className="text-gray-600 dark:text-gray-400 mt-1 text-sm sm:text-base">Set your daily macro and calorie targets</p>
          )}
        </div>

        {captureResult && <CaptureReceiptPanel result={captureResult} />}
        {ownedProfile && (currentView === 'daily' || currentView === 'weekly') && (
          <section aria-labelledby="nutrition-weight-label" className="app-panel mb-4 flex flex-wrap items-center justify-between gap-3 p-3 sm:mb-6 sm:px-6">
            <div>
              <h2 id="nutrition-weight-label" className="font-semibold">Latest self-reported weight</h2>
              <p className="text-gray-600 dark:text-gray-400">{reportedWeight ?? 'No weight reported'}</p>
            </div>
            <Link href="/profile#measurements" className="app-secondary">
              {reportedWeight === null ? 'Add weight' : 'Edit weight'}
            </Link>
          </section>
        )}
        {/* Mobile-Optimized Navigation Header */}
        {currentView === 'camera' && <button type="button" className="app-secondary mb-4" onClick={() => setCurrentView('daily')}>← Back to nutrition</button>}
        <div className={`${currentView === 'camera' ? 'hidden' : ''} bg-white dark:bg-gray-800 rounded-xl p-3 sm:p-6 shadow-sm border border-gray-200 dark:border-gray-700 mb-4 sm:mb-6`}>
          {/* Mobile View Toggle - Horizontal scroll on small screens */}
          <div className="mb-2">
            <div className="grid grid-cols-2 bg-gray-100 dark:bg-gray-700 rounded-lg p-1">
              <button
                onClick={() => setCurrentView('daily')}
                className={`px-3 sm:px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap text-sm sm:text-base ${
                  currentView === 'daily'
                    ? 'app-primary shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100'
                }`}
              >
                Day
              </button>
              <button
                onClick={() => setCurrentView('weekly')}
                className={`px-3 sm:px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap text-sm sm:text-base ${
                  currentView === 'weekly'
                    ? 'app-primary shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100'
                }`}
              >
                Week
              </button>

            </div>
          </div>

          {/* Date Picker */}
          {(currentView === 'daily' || currentView === 'weekly') && (
            <div className="mt-4">
              <label htmlFor="nutrition-date" className="block text-sm font-semibold mb-2 text-gray-700 dark:text-gray-300">
                {currentView === 'daily' ? 'Date' : 'Week Of'}
              </label>
              <input
                type="date"
                id="nutrition-date"
                value={`${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`}
                onChange={(e) => {
                  const newDate = new Date(e.target.value + 'T00:00:00')
                  setSelectedDate(newDate)
                }}
                className="block w-full px-3 py-3 text-base border-2 border-gray-200 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-[var(--accent)] focus:border-[var(--accent-line)] transition-colors bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 box-border"
                style={{
                  minHeight: '48px',
                  fontSize: '16px',
                  colorScheme: 'light dark',
                  maxWidth: '100%',
                  margin: '0',
                  WebkitAppearance: 'none',
                  appearance: 'none'
                }}
              />
            </div>
          )}

          {/* Back button for camera and targets view */}
          {(currentView === 'camera' || currentView === 'targets') && (
            <div className="mt-4">
              <button
                onClick={handleBackToDaily}
                className="flex items-center space-x-2 px-3 sm:px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors touch-target"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                <span className="text-sm sm:text-base">Back to Daily</span>
              </button>
            </div>
          )}
        </div>

        {/* Content */}
        {currentView === 'daily' && (
          <Suspense fallback={<ComponentLoader>Daily Progress</ComponentLoader>}>
            <DailyProgressView
              date={selectedDate}
              onAddMeal={handleAddMeal}
            />
            
            {/* Offline Queue Status */}
            <div className="mt-4 sm:mt-6">
              <OfflineQueueStatus />
            </div>
          </Suspense>
        )}
        
        {currentView === 'weekly' && (
          <Suspense fallback={<ComponentLoader>Weekly Progress</ComponentLoader>}>
            <WeeklyAdherenceView
              weekStart={getWeekStart(selectedDate)}
              onDateSelect={handleDateSelect}
            />
            
            {/* Offline Queue Status */}
            <div className="mt-4 sm:mt-6">
              <OfflineQueueStatus />
            </div>
          </Suspense>
        )}
        
        {currentView === 'targets' && (
          <Suspense fallback={<ComponentLoader>Target Management</ComponentLoader>}>
            <TargetManagement
              onTargetsUpdated={handleTargetsUpdated}
            />
            
            {/* Offline Queue Status */}
            <div className="mt-4 sm:mt-6">
              <OfflineQueueStatus />
            </div>
          </Suspense>
        )}
        
        {currentView === 'camera' && (
          <div className="bg-white dark:bg-gray-800 rounded-xl p-4 sm:p-6 shadow-sm border border-gray-200 dark:border-gray-700">
            {mealInputError && (
              <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
                {mealInputError}
              </div>
            )}
            <Suspense fallback={<ComponentLoader>Meal Input</ComponentLoader>}>
              <MealInputEnhanced
                initialMode={searchParams.get('input') === 'photo' ? 'photo' : searchParams.get('input') === 'voice' ? 'voice' : searchParams.get('input') === 'recent' ? 'recent' : 'all'}
                selectedDate={selectedDate}
                onUploadComplete={handlePhotoUploadComplete}
                onError={handleCameraError}
                userId={user?.id}
              />
            </Suspense>
          </div>
        )}
      </div>
    </div>
    </ProtectedRoute>
  )
}
