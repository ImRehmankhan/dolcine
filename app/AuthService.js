import { API_BASE_URL } from "@env";

// Authentication API Service
class AuthService {
  constructor() {
    // Your actual API endpoint
    this.baseURL = API_BASE_URL || "https://dolcinetech.com/api/location";
  }

  /**
   * Authenticate user with email and code using your real API
   * @param {string} email - User's email address
   * @param {string} code - Access code
   * @returns {Promise<{success: boolean, poiId?: string, message?: string}>}
   */
  async authenticateUser(email, code) {
    try {
      console.log(this.baseURL);
      const response = await fetch(`${this.baseURL}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          code: code.trim(),
        }),
      });

      const result = await response.json();

      // Your API returns success, message, and poiId directly
      if (result.success) {
        return {
          success: true,
          poiId: result.poiId,
          message: result.message || "Login successful",
        };
      } else {
        return {
          success: false,
          message: result.message || "Invalid email or code",
        };
      }
    } catch (error) {
      console.error("Auth API Error:", error);

      if (error.name === "TypeError" && error.message.includes("Network request failed")) {
        return {
          success: false,
          message: "Network error. Please check your internet connection.",
        };
      }

      return {
        success: false,
        message: "Unable to connect to authentication server. Please try again later.",
      };
    }
  }

  /**
   * Test method for development - replace with actual API call
   * @param {string} email
   * @param {string} code
   * @returns {Promise<{success: boolean, poiId?: string, message?: string}>}
   */
  async authenticateUserTest(email, code) {
    // Simulate API delay
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Test credentials for development
    const testCredentials = [
      { email: "test@example.com", code: "123456", poiId: "6892450ac9b90f459b088729" },
      { email: "demo@dolcine.com", code: "demo123", poiId: "6892450ac9b90f459b088730" },
      { email: "user@test.com", code: "test456", poiId: "6892450ac9b90f459b088731" },
    ];

    const user = testCredentials.find((cred) => cred.email === email.trim().toLowerCase() && cred.code === code.trim());

    if (user) {
      return {
        success: true,
        poiId: user.poiId,
        message: "Authentication successful",
      };
    } else {
      return {
        success: false,
        message: "Invalid email or code. Try: test@example.com / 123456",
      };
    }
  }

  /**
   * Validate email format
   * @param {string} email
   * @returns {boolean}
   */
  validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  /**
   * Validate code format - 6 character alphanumeric code
   * @param {string} code
   * @returns {boolean}
   */
  validateCode(code) {
    // 6-character alphanumeric code (like ABC123)
    const codeRegex = /^[A-Za-z0-9]{6}$/;
    return codeRegex.test(code.trim());
  }
}

export default new AuthService();
