from pathlib import PurePosixPath

# File extension -> language the runner understands.
RUNNABLE = {
    ".py": "python",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".c": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
}

STARTERS = {
    "python": {
        "main.py": 'def greet(name: str) -> str:\n    return f"Hello, {name}!"\n\n\n'
        'if __name__ == "__main__":\n    print(greet("Codenest"))\n'
    },
    "javascript": {
        "main.js": "function greet(name) {\n  return `Hello, ${name}!`;\n}\n\n"
        'console.log(greet("Codenest"));\n'
    },
    "typescript": {
        "main.ts": "function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n\n"
        'console.log(greet("Codenest"));\n'
    },
    "c": {
        "main.c": "#include <stdio.h>\n\nint main(void) {\n"
        '    printf("Hello, %s!\\n", "Codenest");\n    return 0;\n}\n'
    },
    "cpp": {
        "main.cpp": "#include <iostream>\n#include <string>\n\n"
        "std::string greet(const std::string& name) {\n"
        '    return "Hello, " + name + "!";\n}\n\n'
        'int main() {\n    std::cout << greet("Codenest") << "\\n";\n}\n'
    },
}


def language_of(path: str) -> str | None:
    return RUNNABLE.get(PurePosixPath(path).suffix.lower())
