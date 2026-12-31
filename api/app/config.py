from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

PROVIDERS = {
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-3.8-flash"),
    "openai": ("https://api.openai.com/v1", "gpt-6.2-sol"),
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_ignore_empty=True, extra="ignore")

    database_url: str = "postgresql+psycopg://codenest:codenest@localhost:5432/codenest"
    internal_secret: str
    sync_url: str = "http://localhost:1235"
    runner_url: str = "http://localhost:8100"
    cookie_secure: bool = False
    session_days: int = 30

    ai_provider: Literal["gemini", "openai"] = "gemini"
    ai_api_key: str = ""
    ai_model: str = ""
    ai_base_url: str = ""

    # Per address. Generous, because a whole classroom can share one.
    registrations_per_hour: int = 200
    runs_per_minute: int = 20
    ai_requests_per_minute: int = 15
    # Runs in progress, including those waiting for the runner. Each one holds one of the
    # API's 40 worker threads, so the total must stay well below that.
    concurrent_runs_per_user: int = 2
    concurrent_runs: int = 20

    @property
    def ai_endpoint(self) -> str:
        return (self.ai_base_url or PROVIDERS[self.ai_provider][0]).rstrip("/")

    @property
    def ai_model_name(self) -> str:
        return self.ai_model or PROVIDERS[self.ai_provider][1]


settings = Settings()
