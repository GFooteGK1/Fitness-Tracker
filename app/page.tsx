export default function Home() {
  return (
    <div className="space-y-6">
      {/* Hero Section */}
      <div className="app-panel p-6 sm:p-8">
        <h1 className="text-3xl font-bold mb-2">Welcome to SociusFit</h1>
        <p className="app-muted text-lg mb-6">
          Track your workouts and meals in one place.
        </p>
        <div className="flex flex-col sm:flex-row gap-4">
          <a 
            href="/auth/signup" 
            className="app-primary"
          >
            Get Started
          </a>
          <a 
            href="/auth/signin" 
            className="app-secondary transition-colors text-center"
          >
            Sign In
          </a>
        </div>
      </div>

      {/* Features Grid */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm border border-gray-200 dark:border-gray-700">
          <div className="text-2xl mb-3" aria-hidden="true">🏋️</div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Smart Workout Tracking
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Log workouts with AI-powered parsing. Support for photo OCR, voice input, and manual entry.
          </p>
          <a href="/log" className="text-[var(--accent)] hover:underline font-medium">
            Start Logging →
          </a>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm border border-gray-200 dark:border-gray-700">
          <div className="text-2xl mb-3" aria-hidden="true">🍽️</div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Nutrition Tracking
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Track meals with photo analysis and AI-powered nutrition insights for optimal performance.
          </p>
          <a href="/food-progress" className="text-[var(--accent)] hover:underline font-medium">
            Track Nutrition →
          </a>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm border border-gray-200 dark:border-gray-700">
          <div className="text-2xl mb-3" aria-hidden="true">📊</div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Performance Analytics
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Comprehensive dashboard with workout stats, nutrition adherence, and progress tracking.
          </p>
          <a href="/dashboard" className="text-[var(--accent)] hover:underline font-medium">
            View Dashboard →
          </a>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-sm border border-gray-200 dark:border-gray-700">
          <div className="text-2xl mb-3" aria-hidden="true">🔍</div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            AI Coach
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Ask questions, discuss your program, and get feedback grounded in your training data.
          </p>
          <a href="/coach" className="text-[var(--accent)] hover:underline font-medium">
            Talk to Coach →
          </a>
        </div>
      </div>

      {/* Quick Stats */}
      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl p-6">
        <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 mb-4">
          Why Choose SociusFit?
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
          <div>
            <div className="text-2xl font-bold text-[var(--accent)]">3x</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">Faster Parsing</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">AI</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">Powered Analysis</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-purple-600 dark:text-purple-400">📱</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">Mobile First</div>
          </div>
          <div>
            <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">🔄</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">Real-time Sync</div>
          </div>
        </div>
      </div>
    </div>
  );
}
