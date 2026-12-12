# 运行依赖

后端主机需要 Python 3.12、FFmpeg 和 ffprobe。Ubuntu/Debian 安装：

```bash
sudo apt-get update
sudo apt-get install -y ffmpeg
ffmpeg -version
ffprobe -version
```

AI 纪要使用 FFmpeg 将录像转为 16 kHz 单声道 MP3 并按供应商限制分片。未安装 FFmpeg 时会回退上传原始录像，可能因格式、时长或文件大小限制而转录失败。

也可使用 `backend/Dockerfile` 构建后端镜像，镜像已包含 FFmpeg：

```bash
docker build -t meetingroom-backend backend
```

MiniMax 请在 AI 模型管理中选择 MiniMax，或将 OpenAI 兼容接口的转录路径设为 `speech_to_text`、转录模型设为 `asr-1.0`。保存前分别执行“测试对话”和“测试转录”。
