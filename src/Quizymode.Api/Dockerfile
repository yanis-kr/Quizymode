# See https://aka.ms/customizecontainer to learn how to customize your debug container and how Visual Studio uses this Dockerfile to build your images for faster debugging.

# This stage is used when running from VS in fast mode (Default for Debug configuration)
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS base
# The base stage stays root so Visual Studio fast mode can mount and run the debug build. The release user is
# set in the final stage as an explicit UID: APP_UID is not set on Lightsail, so USER $APP_UID cannot be used.
WORKDIR /app
EXPOSE 8080
EXPOSE 8081


# This stage is used to build the service project
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG BUILD_CONFIGURATION=Release
WORKDIR /src
COPY ["Directory.Build.props", "Directory.Packages.props", "global.json", "./"]
COPY ["src/Quizymode.Api/Quizymode.Api.csproj", "Quizymode.Api/"]
COPY ["src/Quizymode.Api.ServiceDefaults/Quizymode.ServiceDefaults.csproj", "Quizymode.Api.ServiceDefaults/"]
RUN dotnet restore "./Quizymode.Api/Quizymode.Api.csproj"
COPY src/Quizymode.Api/. ./Quizymode.Api/
COPY src/Quizymode.Api.ServiceDefaults/. ./Quizymode.Api.ServiceDefaults/
COPY docs /docs
COPY data/seed-dev /data/seed-dev
WORKDIR "/src/Quizymode.Api"

# This stage is used to publish the service project to be copied to the final stage
FROM build AS publish
ARG BUILD_CONFIGURATION=Release
ARG APP_VERSION=3.0.0
ARG SOURCE_REVISION_ID=local
RUN dotnet publish "./Quizymode.Api.csproj" -c $BUILD_CONFIGURATION -o /app/publish /p:UseAppHost=false /p:Version=$APP_VERSION /p:InformationalVersion=$APP_VERSION+$SOURCE_REVISION_ID /p:SourceRevisionId=$SOURCE_REVISION_ID

# This stage is used in production or when running from VS in regular mode (Default when not using the Debug configuration)
FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
# Pull in the fixed glibc packages when the base image is behind (Trivy enforces fixed HIGH/CRITICAL findings, #906).
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libc-bin libc6 \
    && rm -rf /var/lib/apt/lists/*
ENV APP_SEED__PATH=data/seed-dev
# Run as the image's non-root user app (UID/GID 1654, AC 7.11.32). Root owns /app and the files stay world-readable;
# the API only reads them. Port 8080 is above 1024, so no extra capability is needed.
USER 1654:1654
ENTRYPOINT ["dotnet", "Quizymode.Api.dll"]
