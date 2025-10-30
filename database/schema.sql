-- Tạo database
CREATE DATABASE iot_control;
USE iot_control;

-- Bảng lưu dữ liệu cảm biến (bỏ cột co2)
CREATE TABLE sensor_data (
    id INT AUTO_INCREMENT PRIMARY KEY,
    timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    temperature FLOAT,
    humidity FLOAT,
    light FLOAT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Bảng lưu lịch sử hành động
CREATE TABLE action_history (
    id INT AUTO_INCREMENT PRIMARY KEY,
    timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    device ENUM('light', 'fan', 'air') NOT NULL,
    action ENUM('on', 'off') NOT NULL,
    result ENUM('success', 'fail') NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Index để tối ưu truy vấn
CREATE INDEX idx_sensor_timestamp ON sensor_data(timestamp);
CREATE INDEX idx_action_timestamp ON action_history(timestamp);
CREATE INDEX idx_action_device ON action_history(device);

-- Nếu DB đã tồn tại và có cột co2, chạy lệnh sau để gỡ:
-- ALTER TABLE sensor_data DROP COLUMN co2;
