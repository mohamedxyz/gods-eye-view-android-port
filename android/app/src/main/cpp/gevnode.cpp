// Starts Node.js in this process. Node can start once per process.
#include <android/log.h>
#include <fcntl.h>
#include <jni.h>
#include <pthread.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace node {
int Start(int argc, char* argv[]);
}

namespace {

constexpr char kTag[] = "gev-node";

struct LogPipe {
  int source;
  int file;
};

// Copies Node's output to logcat and to the log the error screen shows.
void* PumpLog(void* raw) {
  auto* log = static_cast<LogPipe*>(raw);
  std::string line;
  char buffer[2048];
  ssize_t size;
  while ((size = read(log->source, buffer, sizeof(buffer))) > 0) {
    if (log->file >= 0) (void)!write(log->file, buffer, size);
    for (ssize_t i = 0; i < size; i++) {
      if (buffer[i] != '\n' && line.size() < 3000) {
        line += buffer[i];
        continue;
      }
      __android_log_write(ANDROID_LOG_INFO, kTag, line.c_str());
      line.clear();
      if (buffer[i] != '\n') line += buffer[i];
    }
  }
  return nullptr;
}

std::string ToString(JNIEnv* env, jstring value) {
  const char* chars = env->GetStringUTFChars(value, nullptr);
  std::string result(chars);
  env->ReleaseStringUTFChars(value, chars);
  return result;
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL Java_app_gevport_NodeService_startNode(
    JNIEnv* env, jobject, jobjectArray arguments, jstring directory,
    jstring log_file) {
  if (chdir(ToString(env, directory).c_str()) != 0) return -1;

  int ends[2];
  if (pipe(ends) == 0) {
    int file = open(ToString(env, log_file).c_str(),
                    O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    setvbuf(stdout, nullptr, _IOLBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    dup2(ends[1], STDOUT_FILENO);
    dup2(ends[1], STDERR_FILENO);
    close(ends[1]);
    pthread_t thread;
    if (pthread_create(&thread, nullptr, PumpLog,
                       new LogPipe{ends[0], file}) == 0)
      pthread_detach(thread);
  }

  // libuv needs the arguments next to each other in memory.
  const jsize count = env->GetArrayLength(arguments);
  std::string block;
  std::vector<size_t> offsets;
  for (jsize i = 0; i < count; i++) {
    auto item = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
    offsets.push_back(block.size());
    block += ToString(env, item);
    block += '\0';
    env->DeleteLocalRef(item);
  }
  std::vector<char*> argv;
  for (size_t offset : offsets) argv.push_back(&block[offset]);
  argv.push_back(nullptr);
  return node::Start(count, argv.data());
}
