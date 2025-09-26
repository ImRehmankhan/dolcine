// Test your API integration
import AuthService from "./app/AuthService.js";

// Test function
const testApiIntegration = async () => {
  console.log("🧪 Testing API Integration...");
  console.log("📡 API Endpoint:", "http://127.0.0.1:8080/api/location/login");

  // Test with sample credentials
  const testEmail = "thirdparty@example.com";
  const testCode = "ABC123";

  console.log(`📤 Testing login with: ${testEmail} / ${testCode}`);

  try {
    const result = await AuthService.authenticateUser(testEmail, testCode);

    console.log("📥 API Response:", result);

    if (result.success) {
      console.log("✅ Login successful!");
      console.log("🎯 POI ID:", result.poiId);
      console.log("💬 Message:", result.message);
    } else {
      console.log("❌ Login failed:");
      console.log("💬 Message:", result.message);
    }
  } catch (error) {
    console.error("🚨 Test failed:", error);
  }
};

// Run test
testApiIntegration();

export default testApiIntegration;
