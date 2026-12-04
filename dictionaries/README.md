# Thư mục nạp sẵn từ điển (Pre-bundled Dictionaries)

Đặt sẵn các file từ điển (`.txt`, `.tsv`, `.json`) vào thư mục này trước khi chạy hoặc deploy ứng dụng:
- `QualityOverrides.txt`
- `Names.txt`
- `LuatNhan.txt`
- `VietPhrase_1.txt`
- `VietPhrase_2.txt`
- `ChinesePhienAmWords.txt`

Khi server khởi động, các file trong thư mục `/dictionaries` sẽ tự động được nạp thành từng tầng từ điển riêng theo thứ tự ưu tiên mặc định và lưu bền vững vào `/data`.
