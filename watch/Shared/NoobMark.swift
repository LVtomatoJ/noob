import SwiftUI

struct NoobMark: View {
    var size: CGFloat = 22

    var body: some View {
        Canvas { ctx, canvas in
            let s = min(canvas.width, canvas.height) / 18
            ctx.scaleBy(x: s, y: s)
            var prop = Path()
            prop.move(to: CGPoint(x: 6, y: 4))
            prop.addLine(to: CGPoint(x: 1.5, y: 4))
            prop.addArc(center: CGPoint(x: 1.5, y: 2.5), radius: 1.5, startAngle: .degrees(90), endAngle: .degrees(270), clockwise: false)
            prop.addLine(to: CGPoint(x: 2, y: 1))
            prop.addCurve(to: CGPoint(x: 7, y: 3), control1: CGPoint(x: 3.2, y: 1), control2: CGPoint(x: 5.2, y: 1.6))
            prop.addLine(to: CGPoint(x: 12.5, y: 3))
            prop.addArc(center: CGPoint(x: 12.5, y: 4.5), radius: 1.5, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
            prop.addLine(to: CGPoint(x: 12, y: 6))
            prop.addCurve(to: CGPoint(x: 8, y: 4.75), control1: CGPoint(x: 10.6, y: 6), control2: CGPoint(x: 9.1, y: 5.5))
            prop.addLine(to: CGPoint(x: 8, y: 9))
            prop.addLine(to: CGPoint(x: 6, y: 9))
            prop.closeSubpath()
            ctx.fill(prop, with: .color(Noob.propeller))

            var cap = Path()
            cap.move(to: CGPoint(x: 0, y: 16))
            cap.addLine(to: CGPoint(x: 0, y: 15))
            cap.addArc(center: CGPoint(x: 7, y: 15), radius: 7, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
            cap.addLine(to: CGPoint(x: 17, y: 15))
            cap.addArc(center: CGPoint(x: 17, y: 16), radius: 1, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
            cap.addLine(to: CGPoint(x: 1, y: 17))
            cap.addArc(center: CGPoint(x: 1, y: 16), radius: 1, startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
            cap.closeSubpath()
            ctx.fill(cap, with: .color(Noob.fg))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
