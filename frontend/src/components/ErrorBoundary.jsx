import React from 'react';
import { FiAlertTriangle } from 'react-icons/fi';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <div className="min-h-[24rem] flex flex-col items-center justify-center gap-4 theme-card rounded-3xl p-8 m-4">
          <div className="w-16 h-16 rounded-2xl bg-red-100 flex items-center justify-center text-red-500">
            <FiAlertTriangle size={28} />
          </div>
          <h3 className="text-xl font-bold text-gray-900">Something went wrong</h3>
          <p className="text-gray-600 max-w-md text-center text-sm">
            {this.state.error?.message || "An unexpected error occurred in this module."}
          </p>
          <button
            onClick={() => this.setState({ hasError: false, error: null })}
            className="mt-4 btn-accent px-5 py-2.5 rounded-xl transition font-semibold text-sm"
          >
            Try Again
          </button>
        </div>
      );
    }

    return this.props.children; 
  }
}

export default ErrorBoundary;
