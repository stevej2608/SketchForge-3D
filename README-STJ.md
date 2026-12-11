


[Remote Machent](https://www.docker.com/blog/how-to-deploy-on-remote-docker-hosts-with-docker-compose/)

    docker context create debian --docker "host=ssh://jonesst2608@debian-server"

    docker --context debian ps    - it works!


### Build app for remote container

    SKETCHFORGE_PORT=3100 docker --context debian compose -f deploy/docker/compose.yaml up --build -d



Can you inspect this codebase and create an overview of the code layout, save it to ./claude/code-layout.md


I'm interested in adding a *solar deigner* capability to SketchForge. The idea is to use SketchForge to create simple building outline and then use the new *solar deigner* to examine each buiding surface and create a heat-map of the monthly and annual solar energy for the surface.



