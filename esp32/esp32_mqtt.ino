#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include "DHT.h"
#include "config.h" // Thông tin cấu hình WiFi & MQTT

// Định nghĩa chân cảm biến và thiết bị
#define DHTPIN 4
#define DHTTYPE DHT11
#define LIGHT_PIN 34

// Thiết bị (light = đèn, fan = quạt, air = điều hòa)
const int DEVICE_PINS[] = {5, 18, 19};  // [light, fan, air]
const int DEVICE_COUNT = sizeof(DEVICE_PINS)/sizeof(DEVICE_PINS[0]);
const char* DEVICE_NAMES[] = {"light", "fan", "air"};

// Topic MQTT
const char* TOPIC_SENSORS = "esp32/sensors";        // Dữ liệu cảm biến
const char* TOPIC_CONTROL = "esp32/control/#";      // Điều khiển thiết bị
const char* TOPIC_STATUS = "esp32/device/status";   // Phản hồi trạng thái

// Thời gian publish dữ liệu (ms)
unsigned long publishIntervalMs = 5000;
unsigned long lastPublish = 0;

DHT dht(DHTPIN, DHTTYPE);
WiFiClientSecure secureClient;
PubSubClient mqttClient(secureClient);

// Bật/tắt thiết bị theo index
void setDevice(int index, bool on) {
  if (index >= 0 && index < DEVICE_COUNT) {
    digitalWrite(DEVICE_PINS[index], on ? HIGH : LOW);
    
    // Publish trạng thái thiết bị
    char payload[128];
    snprintf(payload, sizeof(payload), 
             "{\"device\":\"%s\",\"action\":\"%s\",\"status\":%s}", 
             DEVICE_NAMES[index], on ? "on" : "off", "true");
    
    mqttClient.publish(TOPIC_STATUS, payload);
    Serial.printf("[MQTT ->] %s | %s\n", TOPIC_STATUS, payload);
  }
}

// Đọc giá trị cảm biến ánh sáng
int readLightSensor(int samples = 6) {
  long sum = 0;
  for (int i = 0; i < samples; i++) {
    sum += analogRead(LIGHT_PIN);
    delay(5);
  }
  return (int)(sum / samples);
}

// Đọc và publish dữ liệu cảm biến
void publishSensorData() {
  // Đọc DHT11
  float temperature = dht.readTemperature();
  float humidity = dht.readHumidity();
  
  // Kiểm tra lỗi DHT
  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("[ERROR] Đọc DHT lỗi - bỏ qua publish");
    return;
  }
  
  // Đọc ánh sáng
  int lightRaw = readLightSensor();
  int light = map(lightRaw, 0, 4095, 0, 1000); // Chuyển đổi sang lux
  if (light < 0) light = 0;
  if (light > 1000) light = 1000;
  
  // Giả lập CO2 (thực tế sẽ dùng cảm biến thật)
  int co2 = 400 + random(0, 600); // Khoảng 400-1000 ppm
  
  // Format JSON payload phù hợp với schema MySQL
  char payload[256];
  snprintf(payload, sizeof(payload),
           "{\"temperature\":%.1f,\"humidity\":%.1f,\"light\":%d,\"co2\":%d}",
           temperature, humidity, light, co2);
  
  // Publish lên MQTT broker
  bool success = mqttClient.publish(TOPIC_SENSORS, payload);
  Serial.printf("[MQTT ->] %s | %s (success=%d)\n", TOPIC_SENSORS, payload, success ? 1 : 0);
}

// Xử lý tin nhắn MQTT
void onMessage(char* topic, byte* payload, unsigned int length) {
  // Chuyển payload thành string
  String message;
  message.reserve(length);
  for (unsigned int i = 0; i < length; i++) {
    message += (char)payload[i];
  }
  
  Serial.printf("[MQTT <-] %s | %s\n", topic, message.c_str());
  
  // Xử lý topic điều khiển
  String topicStr = String(topic);
  if (topicStr.startsWith("esp32/control/")) {
    String deviceName = topicStr.substring(14); // Sau "esp32/control/"
    String action = message;
    
    // Tìm thiết bị theo tên
    for (int i = 0; i < DEVICE_COUNT; i++) {
      if (deviceName.equals(DEVICE_NAMES[i])) {
        if (action.equals("on")) {
          setDevice(i, true);
          return;
        } else if (action.equals("off")) {
          setDevice(i, false);
          return;
        }
      }
    }
    
    // Không tìm thấy thiết bị hoặc hành động không hợp lệ
    char errorPayload[128];
    snprintf(errorPayload, sizeof(errorPayload), 
             "{\"device\":\"%s\",\"action\":\"%s\",\"status\":%s,\"message\":\"%s\"}", 
             deviceName.c_str(), action.c_str(), "false", "Invalid device or action");
    
    mqttClient.publish(TOPIC_STATUS, errorPayload);
  }
}

void connectWiFi() {
  Serial.printf("\nĐang kết nối WiFi -> %s...", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  
  // Chờ kết nối với timeout
  unsigned long startAttemptTime = millis();
  while (WiFi.status() != WL_CONNECTED && 
         millis() - startAttemptTime < 20000) {
    delay(500);
    Serial.print(".");
  }
  
  // Kiểm tra kết quả
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\nKết nối WiFi thành công. IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\nKết nối WiFi thất bại -> khởi động lại ESP32");
    delay(2000);
    ESP.restart();
  }
}

void connectMQTT() {
  // Bỏ qua xác thực chứng chỉ SSL (sản phẩm thật nên dùng chứng chỉ)
  secureClient.setInsecure();
  
  // Thiết lập MQTT
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(onMessage);
  
  // Client ID duy nhất dựa trên MAC của ESP32
  String clientId = "esp32-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  
  // Kết nối với MQTT broker
  Serial.printf("Đang kết nối MQTT -> %s...\n", MQTT_HOST);
  
  unsigned int retries = 0;
  while (!mqttClient.connected() && retries < 5) {
    if (mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASSWORD)) {
      Serial.println("Kết nối MQTT thành công!");
      
      // Subscribe các topic
      mqttClient.subscribe(TOPIC_CONTROL);
      
      // Thông báo ESP32 đã online
      mqttClient.publish(TOPIC_STATUS, "{\"message\":\"ESP32 online\"}");
    } else {
      Serial.printf("Kết nối thất bại, rc=%d, thử lại sau 2s\n", mqttClient.state());
      delay(2000);
      retries++;
    }
  }
  
  if (!mqttClient.connected()) {
    Serial.println("Kết nối MQTT thất bại -> khởi động lại ESP32");
    delay(3000);
    ESP.restart();
  }
}

void checkWiFiConnection() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Mất kết nối WiFi -> kết nối lại");
    connectWiFi();
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  
  Serial.println("\nKhởi động ESP32 IoT Environment Control");
  
  // Khởi tạo DHT
  dht.begin();
  
  // Thiết lập ADC cho cảm biến ánh sáng
  #if defined(ARDUINO_ARCH_ESP32)
    analogSetPinAttenuation(LIGHT_PIN, ADC_11db);
  #endif
  
  // Khởi tạo các chân điều khiển thiết bị
  for (int i = 0; i < DEVICE_COUNT; i++) {
    pinMode(DEVICE_PINS[i], OUTPUT);
    digitalWrite(DEVICE_PINS[i], LOW); // Tắt tất cả thiết bị khi khởi động
  }
  
  // Kết nối mạng
  connectWiFi();
  connectMQTT();
  
  lastPublish = millis();
}

void loop() {
  // Kiểm tra và khôi phục kết nối
  checkWiFiConnection();
  
  if (!mqttClient.connected()) {
    Serial.println("Mất kết nối MQTT -> kết nối lại");
    connectMQTT();
  }
  
  // Xử lý các sự kiện MQTT
  mqttClient.loop();
  
  // Publish dữ liệu cảm biến theo định kỳ
  unsigned long now = millis();
  if (now - lastPublish >= publishIntervalMs) {
    lastPublish = now;
    publishSensorData();
  }
}
